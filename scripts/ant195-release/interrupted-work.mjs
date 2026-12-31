// Fictional migration input only. No API calls, grants, model results, or
// completed actions. The native UI projects resume state from checkpoints.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

const variant = 'interrupted-work-v1'

export function workOptIn(args) {
  const flag = '--interrupted-work'
  if (!args.includes(flag)) return false
  assert.ok(args.length === 3 && args[0] === 'RC23' && args[2] === flag,
    'Choose --interrupted-work only when creating the RC23 fixture')
  return true
}

const message = (turn_id, text) => ({
  role:'user', text, tool_events:[], model_label:null, model:null, gateway:null, turn_id,
})

export function interruptedBook(folder, marker) {
  const at = 1789000000000
  const chat = (id,title) => ({
    id, title, created_at:at, updated_at:at, archived:false, no_project:true, project_roots:[],
    messages:[], execution:[], recorded_turn_ids:[], workflow_runs:[],
  })
  const north = chat('chat-401','North route')
  north.no_project = false
  north.project_roots = [folder]
  north.messages = [message('survey-1',marker)]
  const work = chat('chat-403','Winter inventory')
  const turn_id = 'fixture-inventory-interrupted'
  const text = 'Outline the winter inventory review.'
  const blocked = 'Fictional interruption before dispatch. No action ran.'
  const model = {id:'offline', gateway:'sovereign', coding_tier:1, tools:false, context_bytes:0,
    reasoning_supported:false, reasoning_levels:[], vision_supported:false}
  work.messages = [message(turn_id,text)]
  work.execution = [{timestamp:at, turn_id, kind:'model_turn', tool:'task_paused',
    gateway:model.gateway, model:model.id, summary:blocked, outcome:'paused', details:'', actor:'agent'}]
  const paused = {
    turn_id, model, root:null, messages:[{role:'user',content:text}], rounds:0,
    seen_calls:[], verified_edits:[], pending:[], in_flight:null, blocked,
    provider_registrations:{}, workspace_access:[false,false], waiting_for_workspace:false,
    verified_effects:[], specialist:null, workbench_plan:null,
  }
  return {version:1, active_id:north.id, chats:[north,chat('chat-402','South route'),work],
    checkpoints:{[work.id]:paused}}
}

export function workEvidence(folder, marker) {
  return {variant, workFixtureSha256:createHash('sha256')
    .update(JSON.stringify(interruptedBook(folder,marker))).digest('hex')}
}

export function verifyInterruptedBook(actual, folder, marker) {
  // Compare to the original fixture on *every* entry and exit, including
  // predecessor exit. A chain of identical damaged stores is not enough.
  const expected = interruptedBook(folder,marker)
  assert.equal(actual.active_id,expected.active_id,'Unexpected active conversation at checkpoint')
  assert.equal(actual.version,expected.version,'Interrupted Work store version changed')
  assert.deepEqual(actual.checkpoints,expected.checkpoints,'Interrupted Work checkpoint changed or lost')
  assert.deepEqual(actual.chats.map(chat=>chat.id).sort(),expected.chats.map(chat=>chat.id).sort(),
    'Interrupted Work conversations changed or lost')
  for (const original of expected.chats) {
    const chat = actual.chats.find(item=>item.id===original.id)
    for (const key of ['title','created_at','archived','no_project','project_roots','messages','execution','recorded_turn_ids']) {
      assert.deepEqual(chat[key],original[key],original.id+' '+key+' changed or lost')
    }
    // Rust omits empty workflow_runs and adds project_connections on legacy load.
    if (Object.hasOwn(chat,'workflow_runs')) assert.deepEqual(chat.workflow_runs,[],original.id+' unexpected workflow')
    if (Object.hasOwn(chat,'project_connections')) {
      assert.deepEqual(chat.project_connections,original.project_roots,original.id+' project history changed')
    }
    assert.ok(!Object.hasOwn(chat,'resume'),original.id+' unexpected stored resume projection')
  }
}

export function verifyConversation(rows, title, phase, when) {
  // The native title, WebView region and conversation heading can change at
  // different times. A later good sample must never erase a mismatch.
  const expectOne = (pattern, suffix, label) => {
    const found = rows.filter(r => pattern.test(r))
    assert.ok(found.length === 1 && found[0].endsWith(suffix),
      phase+' '+when+' inconsistent '+label)
  }
  expectOne(/^\d+ pane (North route|Winter inventory|South route) · Ask PAIGE\b/, ' pane '+title+' · Ask PAIGE', 'window title')
  expectOne(/^\d+ pane \(region\) .* · Ask PAIGE - Web content\b/,
    ' pane (region) '+title+' · Ask PAIGE - Web content', 'web region')
  expectOne(/^\d+ text \(heading\) (North route|Winter inventory|South route)\b/,
    ' text (heading) '+title+' Description: '+title, 'conversation heading')
  assert.ok(['North route','South route','Winter inventory'].includes(title))
  const north = title === 'North route'
  const project = north ? '▦ WinterOffice' : '◇ No project'
  expectOne(/^\d+ button .* ▾ Description: Execution environment and project for this conversation\b/,
    ' button '+project+' ▾ Description: Execution environment and project for this conversation', 'project control')
  if (north) expectOne(/^\d+ text Review the winter dispatch list\b/,
    ' text Review the winter dispatch list', 'dispatch message')
  else assert.ok(!rows.some(r=>r.includes('Review the winter dispatch list')), 'Leaked dispatch message')
  if (title !== 'Winter inventory') {
    assert.ok(!rows.some(r => /Fictional interruption|Task needs attention|Resume task|Outline the winter inventory|Checkpoint saved|Saved coding task|View activity|Task options|End task/.test(r)), 'Unrelated paused task or activity')
  }
  return expectOne
}

// The native recorder saves one compact JSON object per sample and builds
// work.json from those exact objects in order. Reconcile the whole folder,
// never a count from the submitted aggregate. This is not capture attestation.
export function verifyWorkOriginals(windows, names, read) {
  const originals = names.filter(n => /^work-.*\.json$/i.test(n))
  const unique = new Set(originals)
  assert.ok(unique.size && unique.size === originals.length, 'Missing or duplicate Work originals')
  const [open,comma,close]=Buffer.from('[,]')
  assert.ok(windows[0] === open && windows.at(-1) === close, 'Expected compact Work observation array')
  let offset=1
  const samples=[]
  for (let i=0; i<originals.length; i++) {
    const name='work-'+String(i).padStart(2,'0')+'.json'
    assert.ok(unique.has(name), 'Missing or misnumbered Work original '+name)
    if (i) assert.equal(windows[offset++],comma,'Missing Work observation separator')
    const raw=read(name)
    assert.ok(windows.subarray(offset,offset+raw.length).equals(raw),'Work aggregate differs from '+name)
    offset+=raw.length
    const sample=JSON.parse(raw.toString('utf8'))
    assert.ok(raw.equals(Buffer.from(JSON.stringify(sample))), 'Noncanonical Work original '+name)
    assert.deepEqual(Object.keys(sample).sort(),['app','rows','when'],'Unexpected Work fields in '+name)
    assert.ok(typeof sample.when==='string' && typeof sample.app==='string' &&
      Array.isArray(sample.rows) && sample.rows.length && sample.rows.every(r=>typeof r==='string'),
      'Malformed Work original '+name)
    samples.push(sample)
  }
  assert.equal(offset,windows.length-1,'Unmatched Work observations')
  return samples
}

// Read the existing Windows migration observations. Never run a task or infer live model evidence.
export function verifyWorkWindows(samples, phases) {
  assert.ok(Array.isArray(samples) && samples.length > 0)
  let previous = 0
  // Per process: first North → paused task → task Activity → return → empty North
  // Activity. Additional observations are kept and checked, never counted as steps.
  const initial=0, north=1, paused=2, inspected=3, returning=4, done=5
  const progress = new Map(phases.map(p => [p.phase,initial]))
  for (const {app,when,rows} of samples) {
    const time = Date.parse(when)
    assert.ok(time > previous && new Date(time).toISOString() === when, 'Stale observation')
    previous = time
    const phase = phases.find(p => time >= p.start && time <= p.end)
    assert.ok(phase && app.toLowerCase() === 'process:'+phase.exe.toLowerCase(),'Wrong process or time')
    const documents = rows.filter(r => /^\d+ document /.test(r))
    assert.equal(documents.length,1)
    // Direct Workbench navigation carries a panel segment. Task options can open
    // the panel in place. Require the exact chat, title and any explicit panel.
    const doc = /^(\d+) document (Winter inventory|North route) · Ask PAIGE Value: http:\/\/tauri\.localhost\/#workspace\/chat\/chat-(401|403)(?:\/(changes|activity))? ID: RootWebArea$/.exec(documents[0])
    assert.ok(doc, 'Unexpected conversation location')
    const task = doc[3] === '403'
    assert.equal(doc[2],task ? 'Winter inventory' : 'North route','Conversation title and location disagree')
    const panels = rows.filter(r => /^\d+ .*(?:\(tab panel\)| ID: workbench-view-)/.test(r))
    assert.ok(panels.length <= 1, 'Duplicate Workbench panels')
    const view = panels.length ? /^\d+ pane \(tab panel\) (Activity|Changes) ID: workbench-view-\1$/.exec(panels[0]) : null
    assert.ok(!panels.length || view, 'Invalid Workbench panel')
    if (doc[4]) assert.equal(view?.[1].toLowerCase(),doc[4],'Workbench panel mismatch')
    const activity = view?.[1] === 'Activity'
    const matches = suffix => rows.some(r => r.endsWith(suffix))
    const expectOne = verifyConversation(rows, doc[2], phase.phase, when)
    const state = progress.get(phase.phase)
    if (task) {
      assert.ok(state >= north && state <= inspected, 'Paused task out of sequence')
      assert.ok(state !== north || !activity, 'Missing paused task before opening Activity')
      assert.ok(state !== inspected || activity, 'Task left Activity before switch')
      if (activity) expectOne(/^\d+ list item Checkpoint saved\b/, ' list item Checkpoint saved', 'task checkpoint')
      expectOne(/^\d+ button .*Resume task\b/, ' button (disabled) Resume task', 'resume control')
      assert.ok(matches(' text Outline the winter inventory review.') &&
        !rows.some(r => r.includes('No recorded activity for this conversation.')),
        'Paused conversation content or activity does not match its task')
      assert.ok(matches(' text Fictional interruption before dispatch. No action ran.') &&
        matches(' text Task needs attention') && matches(' button (disabled) Resume task') &&
        !matches(' button Resume task'), 'Unexpected task or unsafe resume state')
      if (state === north) progress.set(phase.phase,paused)
      if (state >= paused && matches(' button View activity') && activity) progress.set(phase.phase,inspected)
    } else {
      assert.ok(state !== paused, 'Switched back before verifying paused activity')
      // A direct chat switch can close the panel. It must be reopened on North.
      if (activity) expectOne(/^\d+ text No recorded activity for this conversation\./,
        ' text No recorded activity for this conversation.', 'empty activity')
      assert.ok(state !== done || activity, 'Lost final empty activity')
      if (state === initial) progress.set(phase.phase,north)
      else if (state >= inspected) progress.set(phase.phase,activity ? done : returning)
    }
  }
  assert.deepEqual([...progress], [['migration',done],['reopen',done]],'Incomplete Windows Work observations')
}
