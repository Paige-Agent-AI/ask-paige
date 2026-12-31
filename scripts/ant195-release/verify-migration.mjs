// Read-only check of Windows observations and the isolated migration runner's receipts.
// No release decisions or ledger writes. Independent review of original observations required.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {verifyInterruptedBook, verifyWorkOriginals, verifyWorkWindows, verifyConversation, workEvidence} from './interrupted-work.mjs'
import {checkPackaging} from '../verify-packaging.mjs'

const [, , fixture, id, expected, observations, source] = process.argv
assert.match(fixture,/^ask-founder-reopen-[A-Za-z0-9]{6}$/)
assert.match(id,/^RC25[a-zA-Z0-9-]*$/)
assert.match(expected,/^[a-f0-9]{64}$/)
const root=path.resolve(os.tmpdir(),fixture,'profile')
assert.match(source,/^[0-9a-f]{40}$/)
const prior='860cdf42cf841eec2dfe8d7fc94a4038c0d70caeca1d5f8c0980dc462758c680'
const digest=b=>createHash('sha256').update(b).digest('hex')
function bytes(p){
  assert.equal(fs.realpathSync.native(p).toLowerCase(),path.resolve(p).toLowerCase())
  const f=fs.lstatSync(p)
  assert.ok(f.isFile()&&f.nlink===1&&f.size>0)
  return fs.readFileSync(p)
}
const parse=b=>JSON.parse(b.toString('utf8').replace(/^\ufeff/,''))
const ledger=[]
let last=0
function phase(name,release,image){
  const b=bytes(path.join(root,name+'.json'))
  const r=parse(b)
  const start=Date.parse(r.started), end=Date.parse(r.ended)
  assert.equal(r.id,release)
  assert.equal(r.phase,name)
  assert.equal(r.expected,image)
  assert.equal(r.cleanExit,true)
  assert.ok(Number.isSafeInteger(r.pid)&&r.pid>0&&start>last&&end>start&&end<=Date.now())
  last=end
  const exe=path.join(root,name,'paige-desktop.exe')
  const zone=path.join('C:/Users/tonig/paige/custody/ZONES',release)
  const binary=bytes(exe)
  assert.equal(digest(binary),image)
  if(name!=='predecessor')assert.ok(binary.includes(source),'candidate revision missing')
  assert.equal(digest(bytes(path.join(zone,'paige-desktop.exe'))),image)
  const p=parse(bytes(path.join(zone,'PACKAGING-EVIDENCE.json')))
  assert.equal(p.sha256.toLowerCase(),image)
  checkPackaging(p.evidence?.evidence??p.evidence,image,'release')
  ledger.push({phase:name,image,pid:r.pid,processReceipt:digest(b)})
  return {...r,start,end,exe}
}
const initial=phase('predecessor','RC23',prior)
const migration=phase('migration',id,expected)
const reopen=phase('reopen',id,expected)
for(const field of ['registry','scope']){
  assert.match(initial[field],/^[a-f0-9]{64}$/)
  assert.equal(migration[field],initial[field])
  assert.equal(reopen[field],initial[field])
}
const config=n=>bytes(path.join(root,'settings',n+'.json'))
for(const [name,field] of [['scope','scope'],['projects','registry'],['chats','history'],['gateways','gateway']]){
  assert.equal(digest(config(name)),reopen[field])
}
assert.deepEqual(parse(config('gateways')),{selection:'manual',manual_pin:'sovereign::offline',saved_explicitly:true})
assert.equal(parse(config('scope')).grants.length,0)
const store=parse(config('chats'))
assert.equal(store.active_id,'chat-401','wrong conversation active after restart')
const home = path.join(root,'user')
const folder = path.join(home,'WinterOffice')
const registry=parse(config('projects'))
assert.equal(registry.grants.length,1)
assert.equal(registry.grants[0].root,path.join(home,'StudyRepo'))
assert.equal(registry.grants[0].revoked,false)
assert.equal(parse(config('scope')).mode,'selected')
if (process.argv[7] === '--interrupted-work') {
  const original = workEvidence(folder,'Review the winter dispatch list')
  for(const r of [initial,migration,reopen]) {
    assert.equal(r.variant,original.variant)
    assert.equal(r.workFixtureSha256,original.workFixtureSha256)
  }
  assert.equal(migration.history,reopen.history)
  verifyInterruptedBook(store,folder,'Review the winter dispatch list')
  const windows=bytes(observations)
  const folderOfRecord=path.dirname(observations)
  const samples=verifyWorkOriginals(windows,fs.readdirSync(folderOfRecord),
    name=>bytes(path.join(folderOfRecord,name)))
  verifyWorkWindows(samples,[migration,reopen])
  console.log(JSON.stringify({id,expected,source,ledger,windows:digest(windows),history:reopen.history,
    scope:'fictional blocked checkpoint preservation and activity isolation only'}))
  process.exitCode=0
} else {
assert.equal(process.argv.length,7)
assert.equal(store.chats.length,2)
assert.equal(Object.keys(store.checkpoints??{}).length,0)
assert.equal(Object.keys(store.review_drafts??{}).length,1)
for (const [id,title,roots] of [['chat-401','North route',[folder]],['chat-402','South route',[]]]) {
  const entry=store.chats.find(x=>x.id===id)
  assert.equal(entry.title,title)
  assert.equal(entry.no_project,!roots.length)
  assert.deepEqual(entry.project_roots,roots)
  assert.deepEqual(entry.project_connections??[],roots)
  assert.deepEqual(entry.execution,[])
  assert.equal(entry.messages.length,roots.length)
}
const chat=store.chats.find(x=>x.id==='chat-401')
const headline='Review the winter dispatch list'
assert.equal(chat.messages.length,1)
assert.equal(chat.messages[0].text,headline)
const note='Hold the North route note'
assert.ok(!config('chats').includes(note),'plaintext unsent note in conversation store')
let observed=0
function snapshot(label,r,south=false){
  const b=bytes(path.join(observations,label+'.json'))
  const {when,app,observations:rows}=parse(b)
  const time=Date.parse(when)
  assert.ok(time>=r.start&&time<=r.end&&time>observed)
  observed=time
  assert.equal(app.toLowerCase(),('process:'+r.exe).toLowerCase())
  const current=south?'chat-402':'chat-401'
  const title=south?'South route':'North route'
  const pages=rows.filter(x=>/^\d+ document /.test(x))
  assert.equal(pages.length,1)
  assert.ok(pages[0].includes(' document '+title+' · Ask PAIGE Value: http://tauri.localhost/#workspace/chat/'+current+' ID: RootWebArea'),
    'missing or wrong active conversation')
  if(r!==initial) verifyConversation(rows,title,r.phase,when)
  if(south){
    assert.ok(!rows.some(x=>x.includes(note)||x.endsWith(' text '+headline)),'unrelated text visible')
    assert.ok(rows.some(x=>x.includes('No project ▾')))
  }else{
    assert.ok(rows.some(x=>x.endsWith(' text '+headline)))
    assert.ok(rows.some(x=>x.includes('WinterOffice ▾')))
  }
  ledger.push({label,when,raw:digest(b)})
  return rows
}
const before=snapshot('predecessor-menu',initial)
const picker=snapshot('migration-menu',migration)
const first=snapshot('unsentFirst',migration)
const other=snapshot('southB',migration,true)
const unbound=snapshot('southMenuB',migration,true)
const typed=snapshot('migration-draft',migration)
const after=snapshot('reopen-draft',reopen)
const field=rows=>rows.filter(x=>/ text field .*Message Ask PAIGE/.test(x))
assert.equal(field(other).length,1)
assert.ok(field(other)[0].includes('settable')&&!field(other)[0].includes('Value:'))
for(const rows of [first,typed,after]){
  assert.equal(field(rows).length,1)
  assert.ok(field(rows)[0].includes('settable'))
}
assert.ok(field(first)[0].endsWith('Value: '+note))
assert.ok(field(typed)[0].endsWith('Value: '+note))
assert.ok(before.some(x=>x.includes('Options for StudyRepo')))
const second=rows=>rows.some(x=>x.includes(' button StudyRepo ')&&x.endsWith(path.join(root,'user','StudyRepo')))
assert.ok(!second(before)&&before.some(x=>x.endsWith(' button No project')),'prior failure not reproduced')
assert.ok(second(unbound)&&unbound.some(x=>x.endsWith(' button Browse…')))
const menu=second(picker)&&picker.some(x=>x.endsWith(' button Browse…'))&&
  picker.some(x=>x.includes(' button WinterOffice ')&&x.endsWith(path.join(root,'user','WinterOffice')))
// Confirm that the draft is on disk in the fictional builtin account after
// the first process exits, without decrypting it or trusting placeholder text.
const key=digest('chat-401')+':'+digest(JSON.stringify(['composer-v1','local:0',['chat-401',chat.created_at]]))
const saved=store.review_drafts?.[key]
const persisted=migration.history!==initial.history&&migration.history===reopen.history&&
  typeof saved==='string'&&saved.length>32&&Buffer.from(saved,'base64').toString('base64')===saved
const restored=field(after)[0].endsWith('Value: '+note)
console.log(JSON.stringify({id,expected,source,menu,restored,persisted,ledger,scope:'disconnected menu and unsent text observations only'}))
assert.ok(menu,'Missing alternate project or Browse in bound chat')
assert.ok(restored,'Unsent note missing in same conversation after normal restart')
assert.ok(persisted,'Missing durable draft in original account and conversation')
}
