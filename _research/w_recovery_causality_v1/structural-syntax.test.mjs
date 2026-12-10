import test from "node:test"
import assert from "node:assert/strict"
import {declarationSites, structuralGates} from "./structural-syntax.mjs"

test("distinguishes direct module declarations, nested declarations and dynamic imports",()=>{
  for (const [text,cjs,esm] of [["import x from 'x'",1,0],["for (;;) import x from 'x'",1,1],["void import('x')",0,0],
                                ["// import x from 'x'\nvoid 0",0,0]]) {
    const sites=declarationSites(text)
    assert.equal(structuralGates(sites,"commonjs","scoped").importInCjs,cjs)
    assert.equal(structuralGates(sites,"module","scoped").importInCjs,esm)
  }
  assert.equal(structuralGates(declarationSites("if (true) { export const x=1 }"),"module","scoped").exportInCjs,1)
})
test("preserves enclosing function bodies and resets the boundary at a class static block",()=>{
  for(const [source,cjs,esm] of [["return 1",0,1],["function f(){if(1){return 1}}",0,0],
    ["const o={m(){return 3}}",0,0],["function f(){class C {static {return 1}}}",1,1],
    ["class C {static {(()=>{return 1})()}}",0,0]]) {
    const sites=declarationSites(source)
    assert.equal(structuralGates(sites,"module","nodes").returnInEsm,1)
    assert.equal(structuralGates(sites,"commonjs","scoped").returnInEsm,cjs)
    assert.equal(structuralGates(sites,"module","scoped").returnInEsm,esm)
  }
})
test("uses source spans and leaves unrelated syntax errors outside all three cues",()=>{
  const s="/* return fake */\nfunction f() { return 3 }";const sites=declarationSites(s)
  assert.equal(sites.length,1);assert.equal(s.slice(sites[0].start,sites[0].end),"return 3")
  assert.equal(sites[0].returnScope,"function")
  assert.deepEqual(structuralGates(declarationSites("const n = ;"),"module","scoped"),{exportInCjs:0,importInCjs:0,returnInEsm:0})
})
