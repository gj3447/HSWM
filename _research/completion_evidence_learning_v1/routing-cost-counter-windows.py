"""Usage: python3 routing-cost-counter-windows.py NVML_PROBE_JSON MANAGED_ARTIFACT. Output: bounded, whole-device counters by batch and case interval."""
import bisect, json,math,sys,hashlib
from pathlib import Path
from datetime import datetime
from collections import defaultdict
probe_path,art=map(Path,sys.argv[1:3])
path=art/'nvml-counter-series.jsonl'
samples=[json.loads(row) for row in path.read_text().splitlines()]
identity=samples.pop(0)
probe=json.loads(probe_path.read_bytes())
assert probe['device_counter_status']==0 and identity['gpu_identity_digest']==probe['gpu_identity_digest']
series=[s['client_utc_ns'] / 1e9 for s in samples]
energies=[s['millijoules']/1000 for s in samples]
assert len(series)>=2 and min([b-a for a,b in zip(series,series[1:])])>0 and min(b-a for a,b in zip(energies,energies[1:]))>=0
clock_deviation=max(abs((r['client_utc_ns']-samples[0]['client_utc_ns'])-(r['client_mono_ns']-samples[0]['client_mono_ns'])) for r in samples)/1e9
calibration=[]
for cpath in sorted(art.glob("client-provider-clock-*.json")):
    c=json.loads(cpath.read_bytes())
    calibration.append((c["client_minus_dgx_lower_s"], c["client_minus_dgx_upper_s"]))
lo,hi=(min(c[0] for c in calibration),max(c[1] for c in calibration)) if calibration else (None,None)
if calibration:
    server=[s["remote_utc_ns"]/1e9 for s in samples]
    if any(b<=a for a,b in zip(server,server[1:])):raise ValueError("remote clock discontinuity")
    early=[t+lo for t in server];late=[t+hi for t in server]
    series=[t+(lo+hi)/2 for t in server]
else:
    early=late=series
def instant(t):
    i=bisect.bisect_right(series,t)-1
    if i<0 or i>=len(series)-1 or series[i+1]-series[i]>2: raise ValueError('window boundary lacks adjacent counter samples within two seconds')
    f=(t-series[i])/(series[i+1]-series[i])
    left=bisect.bisect_right(late,t)-1; right=bisect.bisect_left(early,t)
    if left<0 or right>=len(series) or series[right]-series[left]>2:raise ValueError("counter or clock bracket unavailable")
    return energies[left],energies[i]+f*(energies[i+1]-energies[i]),energies[right]
def window(t,u):
    if clock_deviation>.25 or u<=t:raise ValueError('incompatible client clocks or interval')
    alo,a,ahi=instant(t);blo,b,bhi=instant(u)
    return [max(0,blo-ahi),b-a,bhi-alo,u-t]
stamp=lambda s:datetime.fromisoformat(s.replace("Z","+00:00")).timestamp()
groups=defaultdict(list)
if len(sys.argv)>3:
    # Equivalent observable boundary on the two live segments, including the
    # interrupted row; missing in-memory native row timers are never imputed.
    transport=json.loads(Path(sys.argv[3]).read_bytes())
    for op in transport["operations"]:
        clock=op["transport"];a=stamp(clock["absolute_start"]["utc"]);b=stamp(clock["absolute_end"]["utc"])
        groups[op["panel"]+"."+op["arm"]].append((a,b))
    stage=next(s for s in json.loads((art/"stage-clock.json").read_bytes())["stages"] if s["name"]=="run")
    groups["batch"]=[(stage["started_unix_ns"]/1e9,stage["finished_unix_ns"]/1e9)]
else:
    run=json.loads((art/"live-cost/run-events.json").read_bytes());plan=json.loads((art/"live-cost/plan.json").read_bytes())
    panels={c["id"]:c["panel"] for c in plan["cases"]}
    start=stamp(run["startedAt"]);groups["batch"]=[(start,start+run["elapsedMs"]/1000)]
    for e in run["events"]:
        a=start+e["startedOffsetMs"]/1000;groups[panels[e["caseId"]]+"."+e["arm"]].append((a,a+e["endToEndMs"]/1000))
result={}
for group,intervals in groups.items():
    obs=[]
    for a,b in intervals:
        try:obs.append(window(a,b))
        except ValueError:pass
    metrics=dict(expected=len(intervals),covered=len(obs))
    if obs and len(obs)==len(intervals):
        low,est,high,s=map(sum,zip(*obs));metrics.update(lower_j=low,interpolated_j=est,upper_j=high,covered_s=s)
    result[group]=metrics
print(json.dumps(dict(counter_measurement='NVIDIA nvmlDeviceGetTotalEnergyConsumption mJ, entire physical accelerator; differences at sample instants. No per-process claim.',clock_calibration_bounds_s=calibration,time_alignment='Run boundaries use client UTC. When clock probes are present, map the remote sample timestamp into client time using the observed clock-offset envelope. Central estimates interpolate; lower/upper bounds use monotonic readings bracketing both endpoints even at the offset extremes. Conditional on clocks remaining inside the observed envelope; not population error bars. Without probes, use client arrivals.',raw_series_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),sample_count=len(samples),max_gap_s=max(b-a for a,b in zip(series,series[1:])),client_wall_mono_drift_s=clock_deviation,direct_interval_j=energies[-1]-energies[0],direct_interval_s=series[-1]-series[0],groups=result),indent=2))
