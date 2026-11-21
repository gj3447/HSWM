"""Usage: python3 routing-cost-nvml-client.py NVML_PROBE_JSON MANAGED_ARTIFACT. Stops after the frozen benchmark or at 4000 seconds."""
import json,os,time,subprocess,signal,sys,hashlib
from pathlib import Path
start_observation,a=map(Path,sys.argv[1:]); probe=json.loads(start_observation.read_bytes()); assert probe['device_counter_status']==0
collector=Path(__file__).with_name('routing-cost-nvml-device.py')
with collector.open() as source,(a/'nvml-counter-series.jsonl').open('x') as out:
 with subprocess.Popen(['ssh','-T','-o','BatchMode=yes','-o','ConnectTimeout=6','-o','ConnectionAttempts=1','-o','StrictHostKeyChecking=yes','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=2','dgx','python3 -u -'],stdin=source,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,bufsize=1) as p:
  try:
   h=json.loads(p.stdout.readline()); assert h['gpu_identity_digest']==probe['gpu_identity_digest']
   out.write(json.dumps({'format':'hswm-board-cumulative-mJ-v1','source_sha256':hashlib.sha256(collector.read_bytes()).hexdigest(),**h})+'\n')
   for line in p.stdout:
    stamp=time.time_ns();mon=time.monotonic_ns();v=json.loads(line);v.update(client_utc_ns=stamp,client_mono_ns=mon);out.write(json.dumps(v)+'\n');out.flush()
    if (a/'independent_audit.started').exists():break
    if (a/'stage-clock.json').exists():
     s=json.loads((a/'stage-clock.json').read_bytes())
     if s.get('exit_code') is not None and s['exit_code']!=0:break
  finally:p.terminate()
