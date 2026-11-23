"""Read just the cumulative board-energy counter of the singleton registered DGX GPU."""
import ctypes as C
import json,time,hashlib
from ctypes import byref
def ident(dev):
 buf=C.create_string_buffer(96)
 assert lib.nvmlDeviceGetUUID(dev,buf,C.sizeof(buf))==0
 return hashlib.sha256(buf.value).hexdigest()
try:
 lib=C.CDLL('libnvidia-ml.so.1'); res=lib.nvmlInit_v2()
 if res: raise RuntimeError('NVML_INIT_STATUS_'+str(res))
 try:
  n=C.c_uint();assert lib.nvmlDeviceGetCount_v2(byref(n))==0 and n.value==1
  dev=C.c_void_p();assert lib.nvmlDeviceGetHandleByIndex_v2(0,byref(dev))==0
  val=C.c_ulonglong();res=lib.nvmlDeviceGetTotalEnergyConsumption(dev,byref(val))
  out=dict(gpu_identity_digest=ident(dev),device_counter_status=int(res),observed_unix_s=time.time())
  if res==0:out['cumulative_millijoules']=val.value
 finally:lib.nvmlShutdown()
except (AttributeError,OSError,RuntimeError,AssertionError) as e:
 out={'status':'UNAVAILABLE','error_class':type(e).__name__}
print(json.dumps(out))
