import ctypes as C, time,json,hashlib
lib=C.CDLL('libnvidia-ml.so.1'); assert lib.nvmlInit_v2()==0
try:
 n=C.c_uint(); assert lib.nvmlDeviceGetCount_v2(C.byref(n))==0 and n.value==1
 d=C.c_void_p(); assert lib.nvmlDeviceGetHandleByIndex_v2(0,C.byref(d))==0
 b=C.create_string_buffer(96); assert lib.nvmlDeviceGetUUID(d,b,C.sizeof(b))==0
 print(json.dumps({'gpu_identity_digest':hashlib.sha256(b.value).hexdigest(),'period_seconds':0.5}),flush=True)
 end=time.monotonic()+4000
 while time.monotonic()<end:
  v=C.c_ulonglong();rc=lib.nvmlDeviceGetTotalEnergyConsumption(d,C.byref(v));assert rc==0
  print(json.dumps({'remote_utc_ns':time.time_ns(),'remote_mono_ns':time.monotonic_ns(),'millijoules':v.value}),flush=True)
  time.sleep(.5)
finally: lib.nvmlShutdown()
