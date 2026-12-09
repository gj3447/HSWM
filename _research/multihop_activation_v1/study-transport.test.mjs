import assert from "node:assert/strict"
import test from "node:test"
import { fetchStudyBytes, studyModelRoot } from "./study-transport.mjs"

const request={url:studyModelRoot+"/chat/completions",method:"POST",headers:{"Content-Type":"application/json"},
  body:Buffer.from('{"model":"fixture"}'),timeoutMs:1000,maximumResponseBytes:3}

test("passes the original wire bytes once and refuses redirects",async()=>{
  let calls=0
  const bytes=await fetchStudyBytes(request,async(url,options)=>{
    calls++
    assert.equal(url,request.url);assert.equal(options.body,request.body)
    assert.equal(options.redirect,"error");assert.equal(options.credentials,"omit")
    return new Response(new Uint8Array([1,2,3]))
  })
  assert.equal(calls,1)
  assert.deepEqual([...bytes],[1,2,3])
})

test("rejects an unsupported request before transport and enforces status and response limits",async()=>{
  for(const invalid of [{url:studyModelRoot+"/unknown"},{method:"GET"},{url:"",method:undefined},{maximumResponseBytes:0}]){
    await assert.rejects(fetchStudyBytes({...request,...invalid},()=>assert.fail("unexpected transport")),/Invalid study/)
  }
  await assert.rejects(fetchStudyBytes(request,async()=>new Response(null,{status:307})),/HTTP 307/)
  await assert.rejects(fetchStudyBytes(request,async()=>new Response("1234")),/byte budget/)
})
