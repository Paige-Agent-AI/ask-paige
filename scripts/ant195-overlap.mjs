// ANT-195. Pure evidence reader for OpenCode's existing native qualification process.
// The independent observer supplies expected, including the digest of exact native export bytes.
// This does not authenticate a producer, authorize execution, or promote a release.
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as same} from 'node:util'
function check(ok, why){ if (!ok) throw new Error(why) }
const id=x=>typeof x==='string' && x.length>0 && x.length<=256 && !/\s/.test(x)
const digest=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x)
const millis=x=>Number.isSafeInteger(x) && x>=1577836800000 && x<8640000000000000
function unique(set,key){
  check(id(key)&& !set.has(key),'missing or repeated identity')
  set.add(key)
}
const fields=['subject','clock','run','agent','source']
const required=['tenant','actor','chat','work','turn','root','grant','mode','selection','provider','model','session','inputs_digest']
const supported=['model','tool']
export function observe(bytes,expected){
  check(Buffer.isBuffer(bytes) && bytes.length<=4194304 && digest(expected?.export_sha256) &&
    createHash('sha256').update(bytes).digest('hex')===expected.export_sha256,'observer digest mismatch')
  const d=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
  check(d.schema==='ANT-195/overlap-v1' && ['native-staged','native-installed'].includes(d.source)
    && digest(d.subject) && fields.every(k=>id(d[k])&&d[k]===expected[k]),'wrong observation')
  check(Number.isSafeInteger(d.error_ms) && d.error_ms>=0 && d.error_ms===expected.error_ms,'unbounded clock')
  check(Array.isArray(d.turns)&&d.turns.length===3 && same(Object.keys(expected.cases).sort(),['A','B','C']),'missing journey')
  const work=new Set(), turns={}, ids=new Set(), journal=new Set(), sessions=new Set(), chats=new Set(), spans=new Map()
  for(const t of d.turns){
    check(['A','B','C'].includes(t.case)&& !turns[t.case],'unknown or repeated case')
    const contract=expected.cases[t.case], s=t.scope
    check(same(contract.scope,s)&&required.every(k=>id(s[k])) && digest(s.inputs_digest),'wrong context')
    unique(work,s.work);unique(chats,s.chat);unique(ids,s.turn);unique(sessions,s.session);unique(journal,t.final)
    check(s.tenant===expected.cases.A.scope.tenant && s.actor===expected.cases.A.scope.actor,'foreign principal')
    check(s.selection==='auto'?s.provider==='sovereign':s.selection===s.provider+'::'+s.model,'unauthorized route')
    check(millis(t.sent)&&millis(t.admitted)&&millis(t.ended)&&t.sent<=t.admitted&&t.admitted<t.ended&&
      t.status==='complete'&&t.additional_cost_micros===0&&t.authorized===true&&t.context_checked===true&&
      t.output_verified===true&&digest(t.result)&&t.result===contract.result,'missing completion or authority')
    check(Array.isArray(t.spans)&&t.spans.length>0 && t.spans.length<=128,'empty spans')
    let last=t.admitted
    for(const p of t.spans){
      check(supported.includes(p.kind)&&p.origin===(p.kind==='model'?'provider_execution':'native_tool_execution')&&
        p.status==='complete'&&same(s,p.scope)&&!spans.has(p.request),'wrong operation')
      unique(ids,p.request);unique(journal,p.start_receipt);unique(journal,p.end_receipt)
      if(p.kind==='model'){
        unique(ids,p.provider_request)
        check(id(p.slot)&&p.slot===contract.slot,'unknown capacity assignment')
        check(p.http===200&&p.output_tokens>0&&Number.isSafeInteger(p.output_tokens)&&
          millis(p.first_output)&&p.first_output>=p.start&&p.first_output<=p.end,'unverified inference')
      } else {
        check(id(p.tool)&&p.effect==='read'&&s.root!=='no-project'&&s.grant!=='none'&&p.resource===s.root,'unverified read')
      }
      check(millis(p.start)&&millis(p.end)&&last<=p.start&&p.start<p.end&&p.end<=t.ended,'invalid interval')
      last=p.end
      spans.set(p.request,p)
    }
    check(t.spans.at(-1).kind==='model' && t.spans.at(-1).finish==='stop','missing final answer')
    turns[t.case]=t
  }
  const {A,B,C}=turns
  check(A.scope.work!==C.scope.work && A.scope.root!==C.scope.root && A.scope.grant!==C.scope.grant &&
    A.spans.some(p=>p.kind==='tool')&&C.spans.some(p=>p.kind==='tool')&&B.spans.every(p=>p.kind==='model'),'missing independent assignments')
  const margin=2*d.error_ms
  for(const p of spans.values()) for(const q of spans.values()){
    if(p!==q&&p.kind==='model'&&q.kind==='model'&&p.slot===q.slot)
      check(Math.min(p.end,q.end)-Math.max(p.start,q.start)<=0,'slot collision')
  }
  check(A.sent<B.sent&&B.sent<B.ended&&B.ended+margin<A.ended&&
    A.spans.some(p=>p.start+margin<B.sent) && A.spans.some(p=>p.start>B.ended+margin),'A must progress before and after B')
  const overlaps=[]
  for(const p of A.spans) for(const q of B.spans){
    const lowerBound=Math.min(p.end,q.end)-Math.max(p.start,q.start)-margin
    if(lowerBound>0)overlaps.push({kind:p.kind+'+model',lower_bound_ms:lowerBound,requests:[p.request,q.request]})
  }
  check(overlaps.length,'no proven overlap')
  return {subject:d.subject,source:d.source,overlaps,simultaneous_inference:overlaps.some(x=>x.kind==='model+model'),
    second_assignment_overlaps_A:C.spans.some(c=>A.spans.some(a=>Math.min(a.end,c.end)-Math.max(a.start,c.start)>margin)),
    timings:d.turns.map(t=>({case:t.case,queued_ms:t.admitted-t.sent,first_model_output_ms:t.spans.find(s=>s.kind==='model').first_output-t.sent,
      elapsed_ms:t.ended-t.sent,model_calls:t.spans.filter(s=>s.kind==='model').length})),additional_cost_micros:0}
}
