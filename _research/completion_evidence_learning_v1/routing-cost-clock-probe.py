from pathlib import Path
import sys,subprocess,time,json
from shlex import quote
code='import sys,time; print("READY",flush=True);\nfor line in sys.stdin: print(time.time_ns(),flush=True)'
cmd=['ssh','-T','-o','BatchMode=yes','-o','ConnectionAttempts=1','-o','ConnectTimeout=6','-o','StrictHostKeyChecking=yes','-o','ServerAliveInterval=5','-o','ServerAliveCountMax=2','dgx','python3 -u -c '+quote(code)]
pairs=[]
with subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1) as proc:
 assert proc.stdout.readline().strip()=='READY'
 for i in range(7):
  begin=time.time_ns();proc.stdin.write('t\n');proc.stdin.flush()
  there=int(proc.stdout.readline().strip());end=time.time_ns()
  pairs.append(dict(local_send_ns=begin,remote_ns=there,local_receive_ns=end))
 proc.stdin.close()
best=min(pairs,key=lambda p:p['local_receive_ns']-p['local_send_ns'])
result=dict(schema='hswm-two-clock-observation/v1',pairs=pairs,client_minus_dgx_lower_s=(best['local_send_ns']-best['remote_ns'])/1e9,client_minus_dgx_upper_s=(best['local_receive_ns']-best['remote_ns'])/1e9,minimum_rtt_ms=(best['local_receive_ns']-best['local_send_ns'])/1e6)
with Path(sys.argv[1]).open('x') as f:json.dump(result,f)
print({k:v for k,v in result.items() if k!='pairs'})
