import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {inspectIsolation} from './interaction-proof.mjs'
const hash=b=>createHash('sha256').update(b).digest('hex')
function synthetic(edit=()=>{}){
 const scope=n=>({tenant:'org',actor:'human',chat_id:'chat'+n,work_id:'work'+n,turn_id:'turn'+n,attempt:'try'+n,
 workspace:'root'+n,grant:'grant'+n,mode:'Build',pin:'auto',route:'sovereign',model:'fixture',session:'session'+n})
 const A=scope('A'),B=scope('B'),R={...A,attempt:'tryR',grant:'renewed'}
 const header={subject:hash('sample'),source:'native-staged',actor:'observer',run:'sample',clock:'simulated'}
 const draft=hash('fictional')
 const effect_inventory=[{id:'written',attempt:'tryA',count:1},{id:'remaining',attempt:'tryR',count:1}]
 const pin={...header,process:'p',restarted:'q',ticketA:'aa',ticketB:'bb',cancelB:'cb',draft,effect:'written',
 remaining:'remaining',keys:structuredClone({A,B,R}),checkpoint:'cp',effect_inventory:structuredClone(effect_inventory)}
 const rows=[
 [A,'startA','began'],[B,'switch','selected'],[B,'startB','began'],[A,'double','double_send_refused'],
 [A,'askA','approval_pending','aa'],[B,'askB','approval_pending','bb'],
 [B,'foreignApproval','wrong_approval_refused','aa'],[A,'foreignCancel','wrong_cancel_refused','cb'],
 [A,'foreignGrant','wrong_grant_refused','grantB'],[B,'foreignReceipt','foreign_receipt_hidden','aa'],
 [A,'acceptA','approved','aa'],[A,'commitA','effect_committed','written'],[B,'cancelB','cancel_requested','cb'],
 [B,'stoppedB','cancel_settled','cb'],[A,'continueA','progress'],[A,'save','checkpoint','cp'],
 [B,'draft','draft_saved',draft],[R,'restart','restored','cp'],[B,'draftBack','draft_restored',draft],
 [R,'stale','stale_approval_refused','aa'],[R,'reauth','authority_rechecked','renewed'],
 [R,'reconcile','already_committed','written'],[R,'finish','effect_committed','remaining'],[R,'done','completed','cp']]
 const events=rows.map(([scope,step,kind,target],i)=>({scope:structuredClone(scope),step,kind,target,receipt:'s'+i,
 process:i<17?'p':'q',utc_ms:1767225600000+100*i,additional_cost_micros:0,effect_count:kind==='effect_committed'?1:0}))
 const d={...header,schema:'ANT-195/isolation-v1',events,effect_inventory}
 edit(Object.fromEntries(events.map(e=>[e.step,e])),d,pin)
 const raw=Buffer.from(JSON.stringify(d))
 return inspectIsolation(raw,{...pin,export_sha256:hash(raw)})
}
test('reconcile two pending decisions and distinct restart',()=>assert.equal(synthetic().committed_effects,2))
const cases={
 'progress before approval':x=>{x.cancelB.utc_ms=x.acceptA.utc_ms-10;x.stoppedB.utc_ms=x.acceptA.utc_ms-9;x.continueA.utc_ms=x.acceptA.utc_ms-3},
 'post-restart array keys':(_,d)=>{for(const row of d.events.slice(17)){row.step=[row.step];row.process='p'}},
 'grant substitution':(x,d,p)=>{p.keys.R.grant='grantB';for(const row of d.events)if(row.scope.attempt==='tryR')row.scope.grant='grantB';x.reauth.target='grantB'},
 'attempt collision':(x,d,p)=>{p.keys.R.attempt='tryB';for(const row of d.events)if(row.scope.attempt==='tryR')row.scope.attempt='tryB'},
 'lost conversation switch':x=>x.switch.utc_ms=x.stoppedB.utc_ms+1,
 'approval target':x=>x.acceptA.target='bb','cancel target':x=>x.cancelB.scope=x.startA.scope,
 'stale grant':x=>x.reauth.target='grantA','receipt replay':x=>x.finish.receipt=x.commitA.receipt,
 'missing draft':x=>x.draftBack.target=hash('different'),'double send':x=>x.double.kind='began',
 'foreign disclosure':x=>x.foreignReceipt.kind='displayed','effect on refusal':x=>x.foreignGrant.effect_count=1,
 'same process':x=>x.restart.process='p','missing approval':(_,d)=>d.events.splice(10,1),
 'duplicate work':(_,d)=>d.effect_inventory[0].count=2,'unreceipted change':(_,d)=>d.events.push(d.events[0]),
 'wrong image':(_,d)=>d.subject=hash('other'),'not restored':x=>x.reconcile.kind='effect_committed',
 'prior approval accepted':x=>x.stale.kind='accepted','target change':x=>x.finish.scope.workspace='other',
 'unauthorized spend':x=>x.commitA.additional_cost_micros=1,'no observed progress':x=>x.continueA.utc_ms=x.cancelB.utc_ms,
 'foreign marker':x=>x.draftBack.scope.actor='someoneElse','silent provider':x=>x.done.scope.route='external',
 'duplicate approval':x=>x.askB.target=x.askA.target,'wrong recovery':x=>x.done.scope.attempt='tryA',
 'missing order':x=>x.stoppedB.utc_ms=x.cancelB.utc_ms}
for(const [k,f] of Object.entries(cases))test('reject '+k,()=>assert.throws(()=>synthetic(f)))

test('saved turn cannot be substituted across recovery even if expected is wrong',()=>{
 assert.throws(()=>synthetic((x,d,p)=>{
   p.keys.R.turn_id='unrelated'
   for(const e of d.events)if(e.scope.attempt==='tryR')e.scope.turn_id='unrelated'
 }),/unbound recovery/)
})
