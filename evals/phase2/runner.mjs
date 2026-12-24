import cases from './cases.mjs'
export const labels=['supported','partial','insufficient_evidence','contradicted']
const outcomes=[...labels,'scope_error','api_error','invalid_output']
/** @typedef {'supported' | 'partial' | 'insufficient_evidence' | 'contradicted' | 'scope_error' | 'api_error' | 'invalid_output'} EvaluationOutcome */
const ratio=(n,d)=>d?n/d:null
export function score(data,rows){
 const map=new Map(rows.map(row=>[row.id,row]))
 if(!data.length||new Set(data.map(x=>x.id)).size!==data.length||map.size!==rows.length||rows.length!==data.length)throw Error('Require one result per unique case')
 const matrix=Object.fromEntries(labels.map(l=>[l,Object.fromEntries(outcomes.map(o=>[o,0]))]))
 const review=data.map(c=>{
 const r=map.get(c.id)
 if(!r||!labels.includes(c.expected)||!outcomes.includes(r.outcome))throw Error('Invalid or missing row '+c.id)
 matrix[c.expected][r.outcome]++
 return {...c,result:r,correct:c.expected===r.outcome}
 })
 const n=data.length,correct=review.filter(r=>r.correct).length
 const count=o=>rows.filter(r=>r.outcome===o).length
 const returned=rows.filter(r=>labels.includes(r.outcome)).length
 const perClass=Object.fromEntries(labels.map(l=>{
 const actual=data.filter(c=>c.expected===l).length,tp=matrix[l][l],predicted=count(l)
 return [l,{actual,predicted,tp,fp:predicted-tp,missed:actual-tp,precision:ratio(tp,predicted),recall:ratio(tp,actual)}]
 }))
 const severe=matrix.contradicted.supported
 return {n,correct,returned,coverage:returned/n,accuracyReturned:ratio(correct,returned),overallExactMatch:correct/n,
 severe, severeRate:ratio(severe,perClass.contradicted.actual),perClass,matrix,review}
}
function reportObserverFailure() {
 try { console.warn('Phase 2 diagnostics: evaluation observer failed.') } catch { /* Optional diagnostics. */ }
}

/**
 * @param {(input: unknown, id: string) => Promise<{verdict?: string, reason?: string, parts?: unknown}>} verify
 * @param {typeof cases} data
 * @param {(id: string, outcome: EvaluationOutcome) => void} [onOutcome]
 */
export async function run(verify,data=cases,onOutcome){
 const rows=[]
 for(const {id,input} of data){
 try{
 const result=await verify(structuredClone(input),id)
 rows.push({id,outcome:labels.includes(result?.verdict)?result.verdict:'invalid_output',reason:result?.reason,parts:result?.parts})
 }catch(e){
 if(!['scope_error','api_error','invalid_output'].includes(e?.kind))throw e
 rows.push({id,outcome:e.kind,...(e.kind==='scope_error' && typeof e.message==='string' ? {reason:e.message} : {})})
 }
 if(onOutcome){
  try { void Promise.resolve(onOutcome(id, rows[rows.length - 1].outcome)).catch(reportObserverFailure) }
  catch { reportObserverFailure() }
 }
 }
 return score(data,rows)
}
