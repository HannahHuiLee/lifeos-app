import test from 'node:test'
import assert from 'node:assert/strict'
import cases from './cases.mjs'
import {run,score,labels} from './runner.mjs'
const [s,p,i,c]=labels
function evaluate(a,b){return score(a.map((expected,id)=>({expected,id})),b.map((outcome,id)=>({outcome,id})))}
test('24 cases, six groups, four labels',()=>{
 assert.equal(cases.length,24)
 assert.deepEqual([...new Set(cases.map(x=>x.group))].map(g=>cases.filter(x=>x.group===g).length),Array(6).fill(4))
 assert.deepEqual(new Set(cases.map(x=>x.expected)),new Set(labels))
 assert.equal(evaluate(labels,labels).overallExactMatch,1)
 assert.equal(new Set(cases.map(x=>x.id)).size,24)
})
test('exercise regression',()=>{
 const a=Array(80).fill(s).concat(Array(120).fill(i))
 const b=Array(45).fill(s).concat(Array(35).fill(i),[s,s],Array(118).fill(i))
 const r=evaluate(a,b)
 assert.equal(r.perClass[s].precision,45/47)
 assert.equal(r.perClass[s].recall,45/80)
 assert.equal(r.overallExactMatch,163/200)
})
test('failures count against coverage and recall',()=>{
 const r=evaluate([s,s,c,p,i],[s,'scope_error',s,p,'api_error'])
 assert.deepEqual([r.coverage,r.accuracyReturned,r.overallExactMatch,r.severeRate,r.perClass[s].recall],[3/5,2/3,2/5,1,1/2])
})
test('zero denominator',()=>{
 const r=evaluate([p],['invalid_output'])
 assert.equal(r.accuracyReturned,null)
 assert.equal(r.perClass[s].precision,null)
 assert.equal(r.severeRate,null)
})
test('reject missing, duplicate and unknown rows',()=>{
 assert.throws(()=>evaluate([s],[]))
 assert.throws(()=>evaluate([s],['oops']))
 assert.throws(()=>score(cases,cases.map(()=>({id:'x',outcome:s}))))
})
test('adapter receives no gold labels',async()=>{
 const r=await run(async input=>{assert.ok(!('expected' in input));return {verdict:s}})
 assert.equal(r.returned,24)
 assert.equal(r.severe,r.perClass[c].actual)
})
test('typed errors, malformed output and unexpected bugs',async()=>{
 const r=await run(async()=>{throw {kind:'scope_error'}})
 assert.equal(r.coverage,0)
 assert.equal((await run(async()=>({}))).returned,0)
 await assert.rejects(run(async()=>{throw Error('bug')}),/bug/)
})
