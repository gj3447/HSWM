"""Integrate sampled DGX board power over observed client intervals (not billing)."""
from bisect import bisect_right
from datetime import datetime
import json
import math
from pathlib import Path
import sys

def seconds(utc):
    return datetime.fromisoformat(utc.replace('Z', '+00:00')).timestamp()

def series(observation):
    rows = observation['samples']
    if len(rows) < 2:
        raise ValueError('insufficient samples')
    # Samples are time-stamped at receipt on the same client that times requests.
    # The power collector persists UTC at whole seconds and monotonic time at
    # subsecond resolution. Intersect the admissible UTC-minus-monotonic
    # offsets rather than treating each timestamp as an exact integer second.
    offsets = [seconds(r['observed_at']) - r['monotonic_s'] for r in rows]
    low, high = max(offsets), min(offsets) + 1
    if low > high or high-low > 0.25:
        raise ValueError('UTC/monotonic offset inconsistent or imprecise')
    times = [(low+high)/2 + r['monotonic_s'] for r in rows]
    if any(b <= a for a,b in zip(times, times[1:])):
        raise ValueError('out-of-order samples')
    watts = [r['power_w'] for r in rows]
    if not all(math.isfinite(w) and w >= 0 for w in watts):
        raise ValueError('invalid power')
    return times, watts

def window(times, watts, start, end):
    if end <= start or start < times[0] or end > times[-1]:
        raise ValueError('window not bracketed')
    i = max(0, bisect_right(times,start)-1)
    joules = 0.
    while i + 1 < len(times) and times[i] < end:
        a,b = times[i:i+2]
        if b-a > 3:
            raise ValueError('sampling gap exceeds 3 seconds')
        left,right = max(start,a),min(end,b)
        slope=(watts[i+1]-watts[i])/(b-a)
        joules += (watts[i]+slope*((left+right)/2-a))*(right-left)
        i+=1
    return joules

def summarize(artifact, segment=None):
    artifact=Path(artifact)
    read=lambda path: json.loads((artifact/path).read_bytes())
    obs=read('board-samples.json'); times,watts=series(obs)
    windows={}
    def add(key,a,b):
        group=windows.setdefault(key,{'expected':0,'covered':0,'seconds':0.,'joules_covered':0.,'gaps':[]})
        group['expected']+=1
        try: j=window(times,watts,a,b)
        except ValueError as e: group['gaps'].append(str(e)); return
        group['covered']+=1; group['seconds']+=b-a; group['joules_covered']+=j
    if segment:
        trace=json.loads(Path(segment).read_bytes())
        stage=next(s for s in read('stage-clock.json')['stages'] if s['name']=='run')
        add('batch',stage['started_unix_ns']/1e9,stage['finished_unix_ns']/1e9)
        for op in trace['operations']:
            clk=op['transport']
            add(op['panel']+'.'+op['arm'],seconds(clk['absolute_start']['utc']),seconds(clk['absolute_end']['utc']))
    else:
        run=read('live-cost/run-events.json'); plan=read('live-cost/plan.json')
        panels={c['id']:c['panel'] for c in plan['cases']}; start=seconds(run['startedAt'])
        add('batch',start,start+run['elapsedMs']/1000)
        for e in run['events']:
            a=start+e['startedOffsetMs']/1000
            add(panels[e['caseId']]+'.'+e['arm'],a,a+e['endToEndMs']/1000)
    for g in windows.values():
        if g['expected']==g['covered']:
            g['joules']=g['joules_covered']
    return {'method':'Piecewise-linear interpolation of whole-device power at client sample arrivals. No extrapolation or interpolation over >3 s gaps. Sum only the declared disjoint client intervals. Shared background and other services included.',
            'sample_count':len(times),'sampled_seconds':times[-1]-times[0],'sampling_max_gap_s':max(b-a for a,b in zip(times,times[1:])),
            'observed_min_w':min(watts),'observed_max_w':max(watts),'windows':windows}
if __name__=='__main__':
    print(json.dumps(summarize(*sys.argv[1:]),indent=2,allow_nan=False))
