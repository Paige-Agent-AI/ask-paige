#!/usr/bin/env node
// ANT-195. Development-only native IPC exercise. Never a release evidence producer.
// Requires the pinned test-feature package and an existing authorized lab.
// --attended adds real native choices. Missing choices remain UNVERIFIED.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { testImage, isolatedFixture, runtimeProject, startHarness, requireFixture,
  requireGrant, ownPagePort, packagedPage } from './packaged-test-fixture.mjs'

const repo = path.resolve(import.meta.dirname, '..')
const attended = process.argv[2] === '--attended'
const sha = data => createHash('sha256').update(data).digest('hex')
let step = 'test package preflight'
let app, harness, socket
const mark = name => { step = name }
const observed = () => console.log('Observed in test package only — ' + step)

function imageBytes() {
  const expected = process.env.PAIGE_TEST_IMAGE_SHA256
  const image = path.resolve(process.env.PAIGE_CONTINUATION_TEST_EXE ||
    path.join(repo,'src-tauri/target-test/release/paige-desktop.exe'))
  if (process.platform !== 'win32' || !image.startsWith(repo + path.sep) ||
      !image.endsWith(path.join('release','paige-desktop.exe')) || !fs.existsSync(image) ||
      fs.realpathSync.native(image).toLowerCase() !== image.toLowerCase() ||
      !/^[a-fA-F0-9]{64}$/.test(expected ?? '')) return null
  const data = fs.readFileSync(testImage(repo, image, 'test', expected))
  assert.equal(sha(data),expected.toLowerCase())
  return data
}

async function bounded(promise, timeout = 15000) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, fail) => {
      timer = setTimeout(() => fail(Error('Operation timed out')), timeout)
    })])
  } finally { clearTimeout(timer) }
}

async function stop() {
  socket?.close()
  socket = undefined
  if (app?.pid && app.exitCode === null && app.signalCode === null) {
    const exited = once(app, 'exit')
    assert.ok(app.kill())
    await bounded(exited)
  }
  app = undefined
}

async function launch(fixture, exe, hash) {
  assert.equal(sha(fs.readFileSync(exe)), hash)
  assert.equal(harness.exitCode, null)
  const view = fs.mkdtempSync(path.join(fixture.root, 'continuation-view-'))
  app = spawn(exe, [], {
    cwd: fixture.root, stdio: 'ignore', windowsHide: !attended,
    env: {...fixture.env, PAIGE_TEST_REMEMBER_FIXTURE:'1', PAIGE_TEST_GATEWAY:'1',
      PAIGE_BROKER_TEST_MODE:'1', WEBVIEW2_USER_DATA_FOLDER:view,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=0 --disable-background-networking'}
  })
  await bounded(once(app, 'spawn'))
  let page, port
  for (let i=0; i<120 && !page; i++) {
    await sleep(250)
    port = ownPagePort(app,view)
    if (!port) continue
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/json/list',
        {signal:AbortSignal.timeout(1000),redirect:'error'})
      if (response.ok) page = packagedPage(await response.json())
    } catch { /* local WebView may still be initializing */ }
  }
  const endpoint = new URL(page?.webSocketDebuggerUrl)
  assert.equal(endpoint.origin, 'ws://127.0.0.1:' + port)
  assert.ok(endpoint.pathname.startsWith('/devtools/page/'))
  socket = new WebSocket(endpoint)
  await bounded(once(socket,'open'))
  let counter = 0
  async function call(name, args={}, expectedError) {
    assert.equal(ownPagePort(app,view),port)
    assert.equal(harness.exitCode,null)
    const id = ++counter
    const expression = '(async()=>{try{return {ok:true,data:await window.__TAURI_INTERNALS__.invoke(' +
      JSON.stringify(name) + ',' + JSON.stringify(args) +
      ')}}catch(error){return {ok:false,error:String(error)}}})()'
    const reply = await bounded(new Promise(resolve => {
      const receive = ({data}) => {
        const message = JSON.parse(data)
        if (message.id !== id) return
        socket.removeEventListener('message', receive)
        resolve(message.result?.result?.value)
      }
      socket.addEventListener('message',receive)
      socket.send(JSON.stringify({id,method:'Runtime.evaluate',
        params:{expression,awaitPromise:true,returnByValue:true}}))
    }), attended ? 90000 : 15000)
    assert.equal(reply?.ok, !expectedError)
    if (expectedError) assert.match(reply.error,expectedError)
    return reply.data
  }
  requireFixture(await call('ask_status'))
  return call
}

async function exercise(data) {
  mark('new isolated settings and local test gateway')
  const dir = runtimeProject(true)
  const fixture = isolatedFixture(dir,true)
  const settings = fixture.env.PAIGE_TEST_CONFIG_DIR
  fixture.env = {...fixture.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_CEILING_DIRECTORIES:dir}
  // A unique path prevents a second launch from focusing a pre-existing instance.
  const exe = path.join(fixture.root,'paige-desktop.exe')
  fs.writeFileSync(exe,data,{flag:'wx'})
  const ordinary = fixture.project
  const git = path.join(dir,'engineering-worktree')
  const fresh = path.join(dir,'unapproved-business-folder')
  fs.mkdirSync(fresh)
  fs.mkdirSync(git)
  execFileSync('git',['init','--quiet','--template=','--initial-branch=main'],{
    cwd:git,env:fixture.env,stdio:'ignore',windowsHide:true})
  assert.equal(fs.existsSync(path.join(ordinary,'.git')),false)
  const contents = new Map([[ordinary,'Event estimate'],[git,'Technical estimate'],[fresh,'Unapproved estimate']])
  for (const [where,value] of contents)
    fs.writeFileSync(path.join(where,'estimate.txt'),value,{flag:'wx'})
  harness = await startHarness(repo,fixture.env)
  let invoke = await launch(fixture,exe,sha(data))
  const disk = () => JSON.parse(fs.readFileSync(path.join(settings,'chats.json'),'utf8'))
  const select = id => invoke('chat_select',{id})
  const pin = (id,root,expectedRoot,error,openFolder=false) =>
    invoke('chat_pin_workspace',{id,root,expectedRoot,openFolder},error)
  async function active(root,remembered) {
    const status = await invoke('broker_status')
    assert.equal(status.scope_unverifiable,false)
    assert.deepEqual(status.remembered_roots,remembered)
    if (root === null) {
      assert.equal(status.granted,false)
      assert.equal(status.root,null)
      await invoke('broker_read_file',{path:'estimate.txt',expectedRoot:ordinary},/no active authorization/)
      return
    }
    requireGrant(status,root)
    const read = await invoke('broker_read_file',{path:'estimate.txt',expectedRoot:root})
    assert.equal(read.content,contents.get(root))
    assert.equal(read.sha256,sha(contents.get(root)))
    await invoke('broker_read_file',{path:'estimate.txt',expectedRoot:root===ordinary ? git : ordinary},
      /active grant differs from the chat project/)
  }
  function bound(chat,id,root,history) {
    assert.equal(chat.id,id)
    assert.equal(chat.no_project,root===null)
    assert.deepEqual(chat.project_roots,root ? [root] : [])
    assert.deepEqual(chat.project_connections,history)
  }
  async function verifyStore() {
    const list = await invoke('chat_list')
    const saved = disk()
    assert.equal(list.active_id,saved.active_id)
    assert.equal(list.chats.length,saved.chats.length)
    for (const chat of list.chats) assert.deepEqual(saved.chats.filter(c=>c.id===chat.id),[chat])
    return saved
  }
  await active(null,[])
  const free = await invoke('chat_new',{noProject:true})
  bound(free,free.id,null,[])
  const unchanged = await verifyStore()
  await pin(free.id,ordinary,null,/Authorize this project first/)
  assert.deepEqual(await verifyStore(),unchanged)
  observed()

  mark('Back cannot create a new grant or request persistence')
  const reuse = (root, error, rememberAccess=false) =>
    invoke('project_open_folder',{root,reuseOnly:true,rememberAccess},error)
  await reuse(ordinary,/This folder needs access/)
  await reuse(ordinary,/Review the original project folder/,true)
  await active(null,[])
  assert.deepEqual(await verifyStore(),unchanged)
  observed()

  mark('session business folder and remembered Git repository with distinct chat pins')
  requireGrant(await invoke('project_open_folder',{root:ordinary,rememberAccess:false}),ordinary)
  const business = await pin(null,ordinary,null)
  bound(business,business.id,ordinary,[ordinary])
  await active(ordinary,[])
  requireGrant(await invoke('project_open_folder',{root:git,rememberAccess:true}),git)
  const code = await pin(null,git,null)
  bound(code,code.id,git,[git])
  await active(git,[git])
  assert.equal(new Set([free.id,business.id,code.id]).size,3)
  assert.ok((await invoke('project_list')).some(item=>item.root===git && item.revoked===false))
  observed()

  mark('stale binding refused, repeat pin idempotent, switching preserves isolated reads')
  const saved = await verifyStore()
  await pin(code.id,ordinary,ordinary,/conversation or project changed/,true)
  await pin(code.id,ordinary,null,/conversation or project changed/)
  assert.deepEqual(await pin(code.id,git,git),code)
  assert.deepEqual(await verifyStore(),saved)
  await active(git,[git])
  for (const [chat,where] of [[business,ordinary],[free,null],[code,git]]) {
    await select(chat.id)
    await active(where,[git])
    assert.equal((await verifyStore()).active_id,chat.id)
  }
  observed()

  mark('Restore a pending draft folder without changing the last saved chat or granting persistence')
  await select(free.id)
  const beforeRestore = await verifyStore()
  await active(null,[git])
  requireGrant(await reuse(ordinary),ordinary)
  await active(ordinary,[git])
  assert.deepEqual(await verifyStore(),beforeRestore)
  await select(code.id)
  await active(git,[git])
  observed()

  let added
  if (attended) {
    mark('real folder denial keeps the draft, declining memory preserves current access')
    const draft = await invoke('chat_new',{noProject:true})
    const original = await verifyStore()
    console.log('Choose Yes to connect unapproved-business-folder, then decline folder access.')
    await pin(draft.id,fresh,null,/Project folder authorization was declined/,true)
    assert.deepEqual(await verifyStore(),original)
    await active(null,[git])
    console.log('Choose Yes again. Allow access with Remember this project unchecked.')
    added = await pin(draft.id,fresh,null,undefined,true)
    bound(added,draft.id,fresh,[fresh])
    await active(fresh,[git])
    await select(code.id)
    await active(git,[git])
    observed()

    mark('operator declines then confirms a target change on the same chat')
    const before = await verifyStore()
    console.log('Choose No for the fixture switch from engineering-worktree to project.')
    await pin(code.id,ordinary,git,/Project selection cancelled/,true)
    assert.deepEqual(await verifyStore(),before)
    await active(git,[git])
    console.log('Choose Yes for the same fixture switch.')
    const changed = await pin(code.id,ordinary,git,undefined,true)
    bound(changed,code.id,ordinary,[git,ordinary])
    assert.deepEqual(changed.project_intervals,[{root:git,start:0,end:0,legacy:false}])
    await active(ordinary,[git])
    const current = await verifyStore()
    await pin(code.id,git,git,/conversation or project changed/)
    assert.deepEqual(await verifyStore(),current)
    console.log('Choose Yes to switch this fixture chat back to engineering-worktree.')
    const back = await pin(code.id,git,ordinary)
    bound(back,code.id,git,[git,ordinary])
    assert.deepEqual(back.project_intervals.map(p=>p.root),[git,ordinary])
    await active(git,[git])
    observed()
  }

  mark('fresh WebView after process restart keeps chats and only the remembered grant')
  const prior = await verifyStore()
  await stop()
  invoke = await launch(fixture,exe,sha(data))
  assert.deepEqual(await verifyStore(),prior)
  await active(git,[git])
  await select(free.id)
  if (added) {
    await select(added.id)
    await active(null,[git])
  }
  await select(business.id)
  await active(null,[git])
  const beforeExpired = await verifyStore()
  await reuse(ordinary,/This folder needs access/)
  await active(null,[git])
  assert.deepEqual(await verifyStore(),beforeExpired)
  await pin(business.id,ordinary,ordinary,/Authorize this project first/)
  await active(null,[git])
  await select(code.id)
  await active(git,[git])
  observed()

  mark('revoke one parked root, preserve the current grant and prevent silent restoration')
  requireGrant(await invoke('project_open_folder',{root:ordinary,rememberAccess:false}),ordinary)
  await select(business.id)
  requireGrant(await invoke('broker_revoke',{root:git}),ordinary)
  await active(ordinary,[])
  await select(free.id)
  await select(code.id)
  await active(null,[])
  await pin(code.id,git,git,/Authorize this project first/)
  await select(business.id)
  await active(ordinary,[])
  const final = await verifyStore()
  for (const old of prior.chats) assert.deepEqual(final.chats.find(c=>c.id===old.id),old)
  observed()
}

try {
  assert.ok(process.argv.length === (attended ? 3 : 2) && (!attended || process.stdin.isTTY))
  const data = imageBytes()
  if (!data) {
    console.error('UNVERIFIED — no local test-feature image with a supplied PAIGE_TEST_IMAGE_SHA256 pin.')
    process.exitCode = 2
  } else {
    await exercise(data)
    if (!attended) {
      console.error('UNVERIFIED — native confirmation and same-chat switching require an attended run.')
      process.exitCode = 2
    }
  }
} catch {
  console.error('FAIL — ' + step)
  process.exitCode = 1
} finally {
  try { await stop() } finally { harness?.kill() }
}
