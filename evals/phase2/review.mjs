import cases from './cases.mjs'
import {writeFileSync} from 'node:fs'
const rows=[['id','scope','level','claim','evidence','proposed','check','humanLabel','scopeOK','evidenceOK','reasonOK','missingClaims','notes']]
for(const {id,input:x,expected,check} of cases)rows.push([id,x.scope,x.level,x.claim,x.evidence.map(e=>e.id+' '+e.text).join(' | '),expected,check,...Array(6).fill('')])
writeFileSync('review.csv',rows.map(r=>r.map(v=>JSON.stringify(v)).join(',')).join('\n')+'\n')
