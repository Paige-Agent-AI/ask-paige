import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {observe} from './ant195-overlap.mjs'

// Fabricated in memory, never used as an installation receipt.
const hash=b=>createHash('sha256').update(b).digest('hex')
const epoch=Date.parse("2026-01-01T02:00:00Z")
function example(){
 const header={source:'native-staged',clock:'simulation-clock',agent:'fake-operator',run:'fixture',subject:hash('example'),error_ms:1}
 const cases={}
 const turns=['A','B','C'].map((key,i)=>{
   const scope={actor:'example',tenant:'test',chat:key,turn:'turn'+key,attempt:'attempt'+key,work:'work'+key,root:i===1?'no-project':'root'+i,grant:i===1?'none':'grant'+i,
    mode:'Plan',selection:'auto',provider:'sovereign',session:'session'+key,model:'fixture-only',inputs_digest:hash('input'+i)}
   const result=hash('result'+i)
   cases[key]={scope:structuredClone(scope),slot:'slot'+key,result,tool:'read_file',opens_ms:epoch,closes_ms:epoch+1000,authorized:true}
   const spans=[]
   function record(kind,a,b){
     const request=key+spans.length
     spans.push({scope:structuredClone(scope),kind,request,additional_cost_micros:0,authorization_receipt:request+'-authority',start:epoch+a,end:epoch+b,
       status:'complete',start_receipt:request+'-begin',end_receipt:request+'-end',
       ...(kind==='model'?{origin:'provider_execution',provider_request:request+'-provider',slot:'slot'+key,admitted_ms:epoch+a,http:200,
         first_output:epoch+a+1,output_tokens:3,finish:'stop'}:
         {origin:'native_tool_execution',tool:'read_file',effect:'read',resource:scope.root})})
   }
   if(i===0){record('model',5,60);record('tool',61,120);record('model',130,145)}
   if(i===1)record('model',32,90)
   if(i===2){record('tool',108,117);record('model',118,130)}
   if(i===0)spans[0].finish='tool_calls'
   return {scope,case:key,result,spans,sent:epoch+[0,25,101][i],admitted:epoch+[1,30,104][i],
     ended:epoch+[150,95,132][i],status:'complete',final:'final'+key,authorized:true,context_checked:true,output_verified:true,additional_cost_micros:0}
 })
 return [{...header,schema:'ANT-195/overlap-v1',turns},{...header,cases}]
}
function run(edit=()=>{},tamper=false){
 const [data,expected]=example()
 edit(...data.turns,data,expected)
 const raw=Buffer.from(JSON.stringify(data))
 return observe(raw,{...expected,export_sha256:tamper?hash('stale'):hash(raw)})
}
test('conservative provider + tool overlap and second assignment',()=>{
 const x=run()
 assert.deepEqual(x.overlaps.map(o=>o.lower_bound_ms),[26,27])
 assert.equal(x.simultaneous_inference,true)
 assert.equal(x.second_assignment_overlaps_A,true)
})
test('tool overlap alone cannot earn simultaneous inference',()=>{
 const x=run(a=>a.spans[0].end=epoch+32)
 assert.equal(x.simultaneous_inference,false)
 assert.equal(x.overlaps[0].kind,'tool+model')
})
test('stale observer pin',()=>assert.throws(()=>run(undefined,true),/digest/))
const bad={
 'spoofed read':a=>a.spans[1].tool='write_file',
 'failed inference':a=>a.spans[0].finish='error',
 'serialized C':(a,b,c)=>{for(const span of c.spans){span.start+=500;span.end+=500;if(span.first_output)span.first_output+=500} c.ended+=500},
 'missing model admission':a=>delete a.spans[0].admitted_ms,
 'unapproved model charge':a=>a.spans[0].additional_cost_micros=1,
 'expired capacity':(a,b,c,d,e)=>e.cases.A.closes_ms=epoch+149,
 'unauthorized case':(a,b,c,d,e)=>e.cases.C.authorized=false,
 'unauthorized operation':a=>delete a.spans[0].authorization_receipt,
 'decision replay':(a,b)=>b.spans[0].authorization_receipt=a.spans[0].authorization_receipt,
 'wrong image':(a,b,c,d)=>d.subject=hash('different'),
 'foreign run':(a,b,c,d)=>d.run='other',
 'foreign clock':(a,b,c,d)=>d.clock='unsynced',
 'clock uncertainty':(a,b,c,d,e)=>d.error_ms=e.error_ms=16,
 'queue':(a,b)=>b.spans[0].origin='queued',
 'UI only':(a,b)=>b.spans[0].origin='visible',
 'http wait':(a,b)=>b.spans[0].origin='http',
 'serial despite active UI':(a,b)=>{a.spans[0].end=epoch+30;a.spans[1].start=epoch+91},
 'no progress after B':a=>{a.spans[2].start=epoch+94;a.spans[1].end=epoch+91},
 'approval wait':a=>a.spans[1].origin='pending_approval',
 'tool not bound':a=>a.spans[1].resource='foreign',
 'unverified response':(a,b)=>b.output_verified=false,
 'external Auto':(a,b,c,d,e)=>{b.scope.provider=e.cases.B.scope.provider=b.spans[0].scope.provider='external'},
 'added cost':a=>a.additional_cost_micros=1,
 'missing time':a=>delete a.spans[0].start,
 'provider missing':a=>delete a.spans[0].provider_request,
 'slot collision':(a,b,c,d,e)=>b.spans[0].slot=e.cases.B.slot='slotA',
 'provider replay':(a,b)=>b.spans[0].provider_request=a.spans[0].provider_request,
 'same chat':(a,b,c,d,e)=>b.scope.chat=e.cases.B.scope.chat=b.spans[0].scope.chat='A',
 'untrusted context':a=>a.context_checked=false,
 'invalid authorization':a=>a.authorized=false,
 'missing assignment':(a,b,c,d)=>d.turns.pop(),
 'receipt reuse':(a,b)=>b.final=a.final,
 'abandoned Work':a=>a.status='interrupted',
 'no model answer':(a,b)=>b.spans[0].finish='length',
 'empty output':(a,b)=>b.spans[0].output_tokens=0,
 'missing last span':(a,b)=>b.spans=[],
 'invalid duration':a=>a.spans[0].end=a.spans[0].start,
}
for(const field of Object.keys(example()[0].turns[0].scope))
 bad['misbound '+field]=a=>a.spans[1].scope[field]='other'
for(const [reason,mutate] of Object.entries(bad))test('reject '+reason,()=>assert.throws(()=>run(mutate)))

// ANT-195: use the same verified native reader and observer pin.
test('two positive pairwise results are not three-way execution',()=>{
 const x=run()
 assert.equal(x.simultaneous_inference,true)
 assert.equal(x.second_assignment_overlaps_A,true)
 assert.deepEqual(x.common_intervals,[])
 assert.equal(x.three_model_overlap,false)
})
function during(a,b,c){
 c.sent=epoch+22
 c.admitted=epoch+23
 Object.assign(c.spans[0],{start:epoch+25,end:epoch+35})
 Object.assign(c.spans[1],{admitted_ms:epoch+35,start:epoch+35,first_output:epoch+36,end:epoch+88})
}
test('positive intersections label the real mix and preserve A/B/C order',()=>{
 const x=run((a,b,c,d)=>{during(a,b,c);d.turns.reverse()})
 assert.equal(x.three_model_overlap,true)
 assert.deepEqual(x.common_intervals,[
   {requests:['A0','B0','C0'],kinds:['model','model','tool'],lower_bound_ms:1},
   {requests:['A0','B0','C1'],kinds:['model','model','model'],lower_bound_ms:23},
   {requests:['A1','B0','C1'],kinds:['tool','model','model'],lower_bound_ms:25}
 ])
})
test('two models and one tool do not establish three simultaneous model executions',()=>{
 const x=run((a,b,c)=>{during(a,b,c);a.spans[0].end=epoch+32})
 assert.equal(x.three_model_overlap,false)
 assert.deepEqual(x.common_intervals.map(h=>h.kinds),[['tool','model','model']])
})
test('no credit when possible common time equals the uncertainty margin',()=>{
 const x=run((a,b,c)=>{during(a,b,c);c.spans[1].start=epoch+58;c.spans[1].first_output=epoch+59})
 assert.equal(x.three_model_overlap,false)
 assert.ok(x.common_intervals.every(h=>h.lower_bound_ms>0))
})
test('coincident endpoints and separated calls do not bridge a gap',()=>{
 const x=run((a,b,c)=>{during(a,b,c);c.spans[0].end=epoch+32;c.spans[1].start=epoch+90;c.spans[1].first_output=epoch+91;c.spans[1].end=epoch+117})
 assert.equal(x.three_model_overlap,false)
 assert.deepEqual(x.common_intervals,[])
})
test('unknown cost or a missing provider receipt does not admit overlaps',()=>{
 assert.throws(()=>run((a,b,c)=>{during(a,b,c);delete c.spans[1].additional_cost_micros}))
 assert.throws(()=>run((a,b,c)=>{during(a,b,c);delete c.spans[1].provider_request}))
})

test('distinct chats cannot share a live attempt even if expected also aliases',()=> {
 assert.throws(()=>run((a,b,c,d,e)=>{
   b.scope.attempt=e.cases.B.scope.attempt=a.scope.attempt
   for(const p of b.spans)p.scope.attempt=a.scope.attempt
 }),/repeated identity/)
})
