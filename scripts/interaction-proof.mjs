// Companion observation reader, one explicit native isolation challenge.
// Checks immutable scope and event ordering against the independent operator's
// expected keys. Does not approve, persist, replay or execute any operation.
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
const require=(v,reason)=>{if(!v)throw new Error(reason)}
const nonempty=x=>typeof x==='string' && /^[^\s]{1,256}$/.test(x)
const sha=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x)
const fields=['tenant','actor','chat_id','work_id','turn_id','attempt','workspace','grant','mode','pin','route','model','session']
const same=(a,b,ks)=>ks.every(k=>a[k]===b[k])
export function inspectIsolation(raw,pin){
  require(Buffer.isBuffer(raw)&&raw.length<=1048576&&createHash('sha256').update(raw).digest('hex')===pin.export_sha256,'export mismatch')
  const d=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))
  require(d.schema==='ANT-195/isolation-v1'&&sha(pin.subject)&&['native-staged','native-installed'].includes(pin.source)
    && [pin.actor,pin.run,pin.clock].every(nonempty)&&same(d,pin,['subject','run','clock','actor','source']),'identity')
  const {A,B,R}=pin.keys
  for (const k of [A,B,R])require(fields.every(f=>nonempty(k[f]))&&(k.pin==='auto'?k.route==='sovereign':k.pin===k.route+'::'+k.model),'pin')
  require(same(A,B,['tenant','actor'])&&['chat_id','turn_id','work_id','workspace','grant','session'].every(f=>A[f]!==B[f]),'non-independent keys')
  require(same(A,R,['actor','tenant','chat_id','turn_id','work_id','workspace','mode','pin','route','model'])&&A.attempt!==R.attempt&&R.grant!==B.grant&&R.session!==B.session&&R.turn_id!==B.turn_id&&R.attempt!==B.attempt&&A.attempt!==B.attempt,'unbound recovery')
  require([pin.process,pin.restarted,pin.ticketA,pin.ticketB,pin.effect,pin.remaining,pin.cancelB,pin.checkpoint].every(nonempty)
    && pin.process!==pin.restarted&&pin.effect!==pin.remaining&&pin.ticketA!==pin.ticketB&&sha(pin.draft),'missing controls')
  const specs={
    startA:[A,'began'],startB:[B,'began'],double:[A,'double_send_refused'],
    switch:[B,'selected'],askA:[A,'approval_pending',pin.ticketA],askB:[B,'approval_pending',pin.ticketB],
    foreignApproval:[B,'wrong_approval_refused',pin.ticketA],foreignCancel:[A,'wrong_cancel_refused',pin.cancelB],
    foreignGrant:[A,'wrong_grant_refused',B.grant],foreignReceipt:[B,'foreign_receipt_hidden',pin.ticketA],
    acceptA:[A,'approved',pin.ticketA],commitA:[A,'effect_committed',pin.effect],
    cancelB:[B,'cancel_requested',pin.cancelB],stoppedB:[B,'cancel_settled',pin.cancelB],
    continueA:[A,'progress'],save:[A,'checkpoint',pin.checkpoint],draft:[B,'draft_saved',pin.draft],
    restart:[R,'restored',pin.checkpoint],draftBack:[B,'draft_restored',pin.draft],
    stale:[R,'stale_approval_refused',pin.ticketA],reauth:[R,'authority_rechecked',R.grant],
    reconcile:[R,'already_committed',pin.effect],finish:[R,'effect_committed',pin.remaining],
    done:[R,'completed',pin.checkpoint]}
  const observed={},receipts=new Set()
  require(new Set([pin.ticketA,pin.ticketB,pin.cancelB,pin.checkpoint,pin.effect,pin.remaining]).size===6,'aliased controls')
  require(Array.isArray(d.events)&&d.events.length===Object.keys(specs).length,'missing or extra events')
  const second=new Set(['restart','draftBack','stale','reauth','reconcile','finish','done'])
  for(const e of d.events){
    require(typeof e.step==='string'&&Object.hasOwn(specs,e.step)&&!Object.hasOwn(observed,e.step),'unverified event')
    const [context,kind,target]=specs[e.step]
    require(equal(context,e.scope)&&e.kind===kind&&e.target===target&&e.process===(second.has(e.step)?pin.restarted:pin.process),'misbound event')
    require(Number.isSafeInteger(e.utc_ms)&&e.utc_ms>=1577836800000&&e.utc_ms<8640000000000000&&nonempty(e.receipt)&&!receipts.has(e.receipt)&&
      e.additional_cost_micros===0&&e.effect_count===(kind==='effect_committed'?1:0),'bad receipt')
    receipts.add(e.receipt);observed[e.step]=e.utc_ms
  }
  function before(...names){
    for(let i=1;i<names.length;i++)require(observed[names[i-1]]<observed[names[i]],'order: '+names[i])
  }
  before('startA','double','commitA')
  before('startA','switch','startB','acceptA')
  before('startA','askA','acceptA','commitA','save','restart','stale','reauth','finish','done')
  before('startB','askB','cancelB','stoppedB','continueA','save')
  before('startB','draft','restart','draftBack')
  before('restart','reconcile','finish')
  before('commitA','continueA','save')
  for(const key of ['foreignApproval','foreignCancel','foreignGrant','foreignReceipt']){
    before('askA',key,'acceptA');before('askB',key,'cancelB')
  }
  require(equal(d.effect_inventory,pin.effect_inventory)&&
    equal(d.effect_inventory,[{id:pin.effect,attempt:A.attempt,count:1},{id:pin.remaining,attempt:R.attempt,count:1}]),'missing independent effect reconciliation')
  return {source:d.source,subject:d.subject,observations:receipts.size,recovery_ms:observed.done-observed.restart,
    cancellation_ms:observed.stoppedB-observed.cancelB,committed_effects:2}
}
