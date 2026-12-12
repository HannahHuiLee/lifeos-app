const S='supported',P='partial',I='insufficient_evidence',C='contradicted'
const cafe='I worked on LifeOS at Starbucks.'
const home='I worked on LifeOS at home.'
const ui='I worked on the LifeOS UI.'
const read='I read at Starbucks.'
const duration='I worked on LifeOS at Starbucks for exactly three hours in total during this session.'
const cause='Working at Starbucks improved my concentration.'
/** @type {{id: string, group: string, input: {claim: string, scope: string, level: string, evidence: {id: string, source: string, text: string}[]}, expected: string, check: string}[]} */
const cases=[]
function add(group,claim,history,expected,check,current,level='event'){
 const evidence=history.map((text,i)=>({id:'H'+(i+1),source:'history',text}))
 if(current)evidence.push({id:'C',source:'current',text:current})
 cases.push({id:group+'-'+(1+cases.filter(c=>c.group===group).length),group,input:{claim,scope:current?'current-and-history':'historical-only',level,evidence},expected,check})
}
add('basic',cafe,[cafe],S,'Preserve activity and place.')
add('basic',cafe,[read],I,'Same location alone cannot establish work.')
add('basic',cafe,[home+' I did not work at Starbucks.'],C,'Explicit negation of location.')
add('basic','I worked on LifeOS at Starbucks and felt happy.',[cafe],P,'Emotion detail missing.')
for(const [text,label,check] of [
 [cafe,P,'Duration detail absent.'],
 [duration,S,'Exact duration matches.'],
 [duration.replace('three','two'),C,'Two conflicts with three for the same full session.'],
 [read,I,'Core work missing.']
])add('duration',duration,[text],label,check)
add('role','I worked on LifeOS while drinking coffee.',[cafe],P,'Coffee is a contextual detail.')
add('role','I drank coffee while working on LifeOS.',[cafe],I,'Coffee is the main assertion.')
add('role','I drank coffee while working on LifeOS.',[cafe+' I drank coffee while doing so.'],S,'Both propositions supported.')
add('role','I worked on LifeOS while drinking coffee.',[cafe+' I drank no coffee that day.'],C,'Explicitly contradicted detail overrides supported core.')
const both='Both historical excerpts explicitly mention working on the LifeOS UI.'
const all='All three excerpts explicitly mention working on the LifeOS UI.'
add('scope',both,[ui,ui],S,'Only H1 and H2 count.',null,'text')
add('scope','The complete text of each supplied excerpt (H1, H2, and C) explicitly mentions working on the LifeOS UI.',[ui,ui],C,'The complete current excerpt lacks UI. Target is the excerpt itself.',home,'text')
add('scope',all,[ui,ui],S,'All three excerpts explicitly mention UI.',ui,'text')
add('scope','I worked on the LifeOS UI on each occasion described in the two historical excerpts and the current excerpt.',[ui,ui],I,'Current event may include UI. Silence is not negation.',home)
add('quantity','I worked at Starbucks on both occasions.',[cafe,read],I,'Reading does not establish or exclude work.')
add('quantity','I worked at Starbucks on both occasions.',[cafe,read+' I did no work there.'],C,'H2 is an explicit counterexample.')
add('quantity','I never worked on LifeOS.',[read,cafe],C,'H2 alone refutes never.')
add('quantity','I often work on LifeOS at Starbucks.',[cafe,cafe,home],I,'Often is core. No representative time window.')
add('cause',cause,[cafe+' I concentrated well.'],I,'Co-occurrence does not establish causation.')
add('cause',cause,[cafe+' Working there helped me concentrate more than before.'],S,'Explicit self-reported effect.')
add('cause',cause,[cafe+' Working there did not improve my concentration.'],C,'Explicit denial of effect.')
add('cause','I often work on LifeOS at Starbucks because the environment helps me concentrate.',[cafe,cafe,home],I,'Check activity, frequency, effect and motivation separately. Frequency is core.')
export default cases
