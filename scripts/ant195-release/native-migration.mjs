// ANT-195, Windows release check. Isolated, fictional, network credentials never supplied.
// Exercise the packaged WebView through actual controls. No broker approvals, interactive control or model credentials supplied by this runner.
import { isolatedFixture } from '../../scripts/packaged-test-fixture.mjs'
import { checkPackaging } from '../../scripts/verify-packaging.mjs'
import { interruptedBook, verifyInterruptedBook, workEvidence, workOptIn } from './interrupted-work.mjs'
import fs from 'node:fs'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const sha=b=>createHash('sha256').update(b).digest('hex')
const prior='860cdf42cf841eec2dfe8d7fc94a4038c0d70caeca1d5f8c0980dc462758c680'
const src=id=>path.resolve('C:/Users/tonig/paige/custody/ZONES',id)
const [, ,id,expected]=process.argv
// Initial creation only: RC23 <sha256> --interrupted-work. Subsequent phases
// infer the immutable variant from the fixture and previous receipt.
const seedWork=workOptIn(process.argv.slice(2))
assert.match(id,/^RC(23|25[a-zA-Z0-9-]*)$/)
assert.match(expected,/^[0-9a-f]{64}$/)
const read=(p)=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\ufeff/,''))
function artifact(build,hash){
 const folder=src(build)
 const file=path.join(folder,'paige-desktop.exe')
 assert.equal(fs.realpathSync.native(file).toLowerCase(),file.toLowerCase())
 const b=fs.readFileSync(file)
 assert.equal(sha(b),hash)
 const report=read(path.join(folder,'PACKAGING-EVIDENCE.json'))
 checkPackaging(report.evidence?.evidence??report.evidence,hash,'release')
 assert.ok(!b.includes('TEST-ONLY local harness gateway')&&!b.includes('force_readback_failure set to'))
 return b
}
const data=artifact(id,expected)
const label=seedWork?undefined:process.argv[4]
const phase=process.argv[5]||'predecessor'
assert.match(phase,/^(?:predecessor|migration|reopen|repeat[0-9]{1,2})$/)
const initial=!label
assert.ok(initial ? id==='RC23'&&phase==='predecessor' : phase!=='predecessor')
if(initial)assert.equal(expected,prior)
else assert.match(id,/^RC25/)
if(label)assert.match(label,/^ask-founder-reopen-[a-zA-Z0-9]{6}$/)
const lab=initial?isolatedFixture():null
const root=lab?.root??path.join(os.tmpdir(),label,'profile')
const sub=n=>path.join(root,n)
assert.equal(path.dirname(path.dirname(root)).toLowerCase(),path.resolve(os.tmpdir()).toLowerCase())
const readOnlyMarker=()=>assert.equal(fs.readFileSync(sub('.fixture'),'utf8'),'ask-founder-v1')
readOnlyMarker()
function checkPath(d){
 assert.equal(fs.realpathSync.native(d).toLowerCase(),path.resolve(d).toLowerCase())
 assert.ok(!fs.lstatSync(d).isSymbolicLink())
}
checkPath(root)
const home=sub('user')
const env=lab?.env??{...Object.fromEntries(Object.entries(process.env).filter(([k]) =>
 /^(SystemRoot|WINDIR|ProgramFiles(?:\\(x86\\))?|ProgramW6432|PROCESSOR_ARCHITECTURE|OS|COMSPEC|SystemDrive|PATHEXT|NUMBER_OF_PROCESSORS|PATH)$/i.test(k))),
 PAIGE_TEST_CONFIG_DIR:sub('settings'),WEBVIEW2_USER_DATA_FOLDER:sub('webview'),APPDATA:sub('roaming'),
 LOCALAPPDATA:sub('local'),USERPROFILE:home,HOME:home,TEMP:sub('temp'),TMP:sub('temp')}
for(const name of ['settings','webview','roaming','local','user','temp'])checkPath(sub(name))
const cfg=env.PAIGE_TEST_CONFIG_DIR
const book=path.join(cfg,'chats.json')
const marker='Review the winter dispatch list'
const repo=path.join(env.USERPROFILE,'StudyRepo')
const folder=path.join(env.USERPROFILE,'WinterOffice')
const git=path.join(process.env.ProgramFiles,'Git','cmd','git.exe')
const fixEnv={...env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_CEILING_DIRECTORIES:env.USERPROFILE}
const write=(p,data)=>fs.writeFileSync(p,typeof data==='string'? data : JSON.stringify(data),{flag:'wx'})
const scope=path.join(cfg,'scope.json')
const active='chat-401'
if(initial){
 for(const d of [folder,repo]) fs.mkdirSync(d)
assert.equal(spawnSync(git,['init','--quiet','--template=','--initial-branch=main'],{cwd:repo,env:fixEnv,windowsHide:true}).status,0)
write(path.join(folder,'note.txt'),'Winter dispatch office')
write(path.join(repo,'note.txt'),'Winter dispatch code')

write(scope,{version:1,mode:'selected',next_id:1,grants:[]})

const chat={id:active,title:'North route',created_at:1789000000000,updated_at:1789000000000,archived:false,
 messages:[{role:'user',text:marker,turn_id:'survey-1'}],no_project:false,project_roots:[folder],execution:[],workflow_runs:[]}
write(book,seedWork?interruptedBook(folder,marker):
 {version:1,active_id:active,chats:[chat,{...chat,id:'chat-402',title:'South route',no_project:true,project_roots:[],messages:[]}]})

 // Seed the previous registry like a returning customer. It is fictional fixture data,
 // never presented as an observed registration or broker authorization.
 write(path.join(cfg,'projects.json'),{version:1,next_id:2,grants:[
   {id:'project-1',name:'StudyRepo',root:repo,granted_at:1789000000000,revoked:false}]})
 write(sub('qualification.json'),{schema:1,prior,root,marker,...(seedWork?workEvidence(folder,marker):{})})
}
secureFile(sub('qualification.json'))
const qualification=read(sub('qualification.json'))
const work=initial?seedWork:Object.hasOwn(qualification,'variant')
const evidence=work?workEvidence(folder,marker):{}
assert.deepEqual(qualification,{schema:1,prior,root,marker,...evidence})
for(const file of [scope,book,path.join(cfg,'projects.json')])checkPath(file)
// A disconnected Sovereign-only pin keeps the normal startup probe local.
// There is no endpoint, no secret and no send. Never use this as model evidence.
const disconnected={selection:'manual',manual_pin:'sovereign::offline',saved_explicitly:true}
const gateway=path.join(cfg,'gateways.json')
const registry=path.join(cfg,'projects.json')
function secureFile(p){
 checkPath(p)
 const st=fs.lstatSync(p)
 assert.ok(st.isFile() && st.nlink===1)
}
function sameFile(p,hash){
 secureFile(p)
 assert.equal(sha(fs.readFileSync(p)),hash)
}
const previous=phase==='migration'?'predecessor':phase==='reopen'?'migration':phase==='repeat1'?'reopen':'repeat'+(Number(phase.slice(6))-1)
if(!initial){
 const lastFile=sub(previous+'.json')
 secureFile(lastFile)
 const receipt=read(lastFile)
 assert.equal(receipt.variant,evidence.variant,'Changed migration variant')
 assert.equal(receipt.workFixtureSha256,evidence.workFixtureSha256,'Changed interrupted Work input')
 assert.equal(receipt.phase,previous)
 assert.equal(receipt.cleanExit,true)
 assert.ok(Date.parse(receipt.started)<Date.parse(receipt.ended)&&Date.parse(receipt.ended)<=Date.now())
 assert.equal(receipt.expected,previous==='predecessor'?prior:expected)
 assert.equal(receipt.id,previous==='predecessor'?'RC23':id)
 sameFile(sub(previous+'/paige-desktop.exe'),receipt.expected)
 if(work){ secureFile(book); verifyInterruptedBook(read(book),folder,marker) }
 sameFile(book,receipt.history)
 sameFile(scope,receipt.scope)
 sameFile(registry,receipt.registry)
 if(receipt.gateway) sameFile(gateway,receipt.gateway)
}
if(!fs.existsSync(gateway)) {
 assert.ok(initial||phase==='migration')
 write(gateway,disconnected)
}
function isolated(){
 for(const dir of [folder,repo,path.join(repo,'.git')])checkPath(dir)
 for(const [dir,text] of [[folder,'Winter dispatch office'],[repo,'Winter dispatch code']])
   sameFile(path.join(dir,'note.txt'),sha(text))
 for(const file of fs.readdirSync(cfg)){
   assert.match(file,/^(?:chats(?:-turn)?\.lock|mcp\.lock|projects\.json|chats\.json|scope\.json|gateways\.json(?:\.bak)?)$/)
   secureFile(path.join(cfg,file))
   if(file.startsWith('gateways.'))assert.deepEqual(read(path.join(cfg,file)),disconnected)
 }
 assert.deepEqual(read(gateway),disconnected)
 const registered=read(registry)
 assert.equal(registered.grants.length,1)
 assert.equal(registered.grants[0].root,repo)
 assert.equal(registered.grants[0].revoked,false)

 const s=read(scope)
 assert.ok(s.version===1 && s.mode==='selected' && Array.isArray(s.grants))
 for (const grant of s.grants) {
  assert.ok(typeof grant.root==='string')
  const g=grant.root.startsWith('\\\\?\\')?grant.root.slice(4):grant.root
  assert.ok([folder,repo].includes(g)&&!grant.full_access)
 }
 assert.equal(s.grants.length,0)
 const c=read(book)
 if(work)verifyInterruptedBook(c,folder,marker)
 else assert.equal(c.chats.length,2)
 assert.deepEqual(c.chats.find(e=>e.id===active).project_roots,[folder])
 assert.deepEqual(c.chats.find(e=>e.id==='chat-402').project_roots,[])
 assert.equal(c.chats.find(e=>e.id===active).messages[0].text,marker)
 assert.ok(c.chats.some(e=>e.id==='chat-402'))
}
isolated()
const exe=path.join(root,phase,'paige-desktop.exe')
assert.ok(!fs.existsSync(sub(phase+'.json'))&&!fs.existsSync(path.dirname(exe)))
fs.mkdirSync(path.dirname(exe))
fs.writeFileSync(exe,data,{flag:'wx'})
assert.equal(sha(fs.readFileSync(exe)),expected)
console.log('Fixture',root,phase,id,expected)
const app=spawn(exe,[],{cwd:root,windowsHide:false,stdio:'ignore',env:fixEnv})
const exit=once(app,'exit')
await once(app,'spawn')
console.log('Isolated PID',app.pid)
const started=new Date().toISOString()
const [code,signal]=await exit
assert.equal(code,0);assert.equal(signal,null)
assert.equal(sha(fs.readFileSync(exe)),expected)
isolated()
const metadata={phase,expected,id,...evidence,started,ended:new Date().toISOString(),pid:app.pid,
 gateway:sha(fs.readFileSync(gateway)),history:sha(fs.readFileSync(book)),scope:sha(fs.readFileSync(scope)),
 registry:sha(fs.readFileSync(path.join(cfg,'projects.json'))),cleanExit:true,
 outcome:'UNVERIFIED until real window behavior and evidence reviewed'}
write(sub(phase+'.json'),metadata)
console.log(JSON.stringify(metadata))
