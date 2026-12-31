// Exercises only dummy text files in a fresh scratch directory.
// The real release script is read as patch input and is never invoked.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { renameSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, realpathSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { core, gate } from './continuity.mjs'

const sha = value => createHash('sha256').update(value).digest('hex')
const read = file => readFileSync(file, 'utf8')
const guard = join(import.meta.dirname, 'continuity.mjs')
const scratch = resolve(import.meta.dirname, '../../check70.local/ux90/gate')
mkdirSync(scratch, { recursive: true })
assert.equal(realpathSync.native(scratch).toLowerCase(), scratch.toLowerCase())
const root = mkdtempSync(join(scratch, 'gate-'))
const env = { SystemRoot: process.env.SystemRoot, TEMP: root, TMP: root }
const epoch = Date.now()
const asUtc = delta => new Date(epoch + 1000 * delta).toISOString().replace(/\.\d+Z$/, 'Z')
const rowAt = asUtc(-20)
const previous = 'dummy outgoing bytes'
const candidate = 'dummy candidate bytes'
const baseline = 'dummy qualified older installation'
const short = s => sha(s).slice(0,16).toUpperCase()
function store(file, obj) {
  const data = typeof obj === 'string' ? obj : JSON.stringify(obj)
  writeFileSync(file, data)
  return sha(data)
}

function fixture() {
  const dir = mkdtempSync(join(root, 'example-'))
  const zones = join(dir, 'ZONES'), stage = join(zones, 'RC-new'), base = join(zones, 'RC-old')
  for (const folder of [stage, base]) mkdirSync(join(folder, 'evidence'), { recursive: true })
  const raw = (folder, value) => store(join(folder, 'evidence', sha(value) + '.bin'), value)
  const installed = join(dir,'installed.bin'), ledger = join(dir, 'zone-ledger.jsonl')
  const image = join(stage, 'paige-desktop.exe')
  store(installed, previous)
  store(image, candidate)
  const rollback = join(dir, 'rollback')
  mkdirSync(rollback)
  for (const s of [baseline, candidate]) store(join(rollback, 'paige-desktop.' + short(s) + '.exe'), s)
  const route = { id: 'hosted', plan: {models:['a/b'],tools:['read_file']},
    build: {models:['a/b'],tools:['read_file','write_file']} }
  const b = { schema:'ANT-195-baseline-v1',id:'RC-old',sha256:sha(baseline),source:'1'.repeat(40),
    status:'PASS', installed:true, reviewer:'independent',authors:['predecessor-builder'],evidence_sha256:raw(base,'archived proof'),
    capabilities:['drafts'],routes:[route],concurrent:true }
  const pin = { action:'continuity-review',at:rowAt,zone:'Z3',baseline_id:b.id,
    baseline_sha256:store(join(base,'baseline.json'),b),reviewer:'inspector',executor:'operator',predecessor_sha256:sha(previous),
    id:'RC-new',sha256:sha(candidate),source:'2'.repeat(40),authors:['builder'],expires_utc:asUtc(1200) }
  const source = join(dir,'AGENTS.md'), marker = join(dir,'GOVERNING-REVISION.txt')
  pin.governing_sha256 = raw(stage, 'fixture governance')
  store(source,'fixture governance')
  pin.governing_record_sha256 = store(marker,[
    'revision=2026-12-30 / governance reconciliation 4 (customer experience first)','sha256='+pin.governing_sha256.toUpperCase(),
    'source='+source,'repo_copy=docs/governance/AGENTS-2026-12-30-r4.md',
    'prior_revisions=r1 4386FF6FE6F336686EBA312008947A7829E25135FB1CB9A0CC677AC5F93551E1 (historical file); r2 DA3CCA1316ED7CD64EB08EC8FD85CF9E344E706611F1024DFB9CE9A943291650 (historical file); r3 04E22446540CE586D740AFC0F59AF9487A56B5590DCAFA9E762854C24050CCFB (recorded by r4)',''
  ].join('\r\n'))
  const snapshot = raw(stage,'runtime instructions')
  const p = {sha256:sha(candidate),source:'dummy-build',captured_utc:asUtc(-100),verifier:'scripts/packaging-evidence.mjs',
    evidence:{digest:sha(candidate),customProtocol:true,mode:'cargo:dev=false',frontend:true,
      testCommand:false,appTest:false,libTest:false,testGateway:false}}
  const cases = [...core,'ANT-195-cap-drafts','ANT-195-cap-new-test','ANT-195-plan-hosted',
    'ANT-195-build-hosted','ANT-195-concurrent-work']
  function observation(id,status) {
    const row = {id,status,action:'observe',target:'example',at:asUtc(status==='PASS' ? -40 : -200)}
    const proof = {...row,subject_sha256:status==='PASS' ? sha(candidate) : sha('prior failure'),
      evidence_sha256:raw(stage,'fixture '+status+id)}
    if (id === 'ANT-195-governance-continuity' || /^(mandate|boundary)-/.test(id)) {
      proof.governing_sha256 = pin.governing_sha256
      proof.actual_instructions_snapshot_sha256 = status === 'PASS' ? snapshot : raw(stage,'regressed instructions')
    }
    return {...row,receipt_sha256:raw(stage,JSON.stringify(proof))}
  }
  const c = { schema:'ANT-195-v1',id:pin.id,sha256:pin.sha256,source:pin.source,
    predecessor_sha256:sha(previous),baseline_sha256:pin.baseline_sha256,reviewer:pin.reviewer,executor:pin.executor,
    authors:[...pin.authors],status:'PASS',phase:'pre-install',runtime:'windows-native',
    windows:'10.0.12345',webview:'143.0.123.4',profile:'isolated-representative',migrated_from:sha(previous),
    packaging_sha256:store(join(stage,'PACKAGING-EVIDENCE.json'),'\ufeff'+JSON.stringify(p,null,2)),
    reconciliation_sha256:store(join(stage,'DELIVERY-RECONCILIATION.md'),
      [sha(candidate),sha(previous),sha(baseline),pin.source,pin.reviewer].join(' ')),
    rollback_sha256:raw(stage,'restoration evidence'),native_pack_sha256:raw(stage,'dummy native pack'),capabilities:['drafts','new-test'],routes:[structuredClone(route)],
    governing_sha256:pin.governing_sha256,
    instruction_reconciliation:{actual_instructions_snapshot_sha256:snapshot,
      mandate_regression_cases:[observation('mandate-fixture','PASS')],
      negative_boundary_cases:[observation('boundary-fixture','PASS')],
      reintroduction:observation('mandate-fixture','FAIL')},
    incidents:{wrong_root:0,lost_drafts:0,lost_history:0,lost_work:0,unauthorized_access:0,
      unexplained_removals:0,duplicate_effects:0,unavailable_selection:0},
    concurrent:true,journeys:cases.map(x => observation(x,'PASS')),breakage:observation(cases[0],'FAIL') }
  const staged = {action:'stage',id:pin.id,zone:'Z2',hash:short(candidate),source:p.source,at:asUtc(-95)}
  const commit = () => {
    pin.review_sha256 = store(join(stage,'continuity.json'), c)
    const ir = c.instruction_reconciliation
    const counts = group => ({total:group.length,passed:group.length,failed:0,skipped:0,unverified:0})
    store(join(stage,'PREINSTALL-CONTINUITY-GATE.json'), {
      candidate_id:pin.id,artifact_sha256:pin.sha256,result:'PASS',source_commit:pin.source,executor:pin.executor,
      required_checks:['candidate_identity','instruction_reconciliation','mandate_regression','negative_boundaries',
        'capability_preservation','migration','independent_review'].map(id=>({id,status:'PASS'})),
      evidence_artifacts:[c.native_pack_sha256,c.rollback_sha256,c.governing_sha256,
        ir.actual_instructions_snapshot_sha256,c.breakage.receipt_sha256,ir.reintroduction.receipt_sha256,
        ...[...c.journeys,...ir.mandate_regression_cases,...ir.negative_boundary_cases].map(row=>row.receipt_sha256)]
        .map(sha256=>({path:join(stage,'evidence',sha256+'.bin'),sha256})),
      governing_sha256:c.governing_sha256,
      instruction_reconciliation:{governing_revision_confirmed:true,deliberate_reintroduction_detected:true,
        actual_instructions_snapshot_sha256:ir.actual_instructions_snapshot_sha256,
        mandate_regression_cases:counts(ir.mandate_regression_cases),
        negative_boundary_cases:counts(ir.negative_boundary_cases)},
      pack:{name:'ANT-195-v1',sha256:c.native_pack_sha256},
      cases:{total:c.journeys.length,passed:c.journeys.length,failed:0,skipped:0,unverified:0},
      executed_at:asUtc(-40),independent_review:{reviewer:pin.reviewer,report:pin.review_sha256,
        report_path:join(stage,'continuity.json'), report_sha256:pin.review_sha256},
      evidence:c.journeys.map(row => row.receipt_sha256)
    })
    store(ledger, JSON.stringify(staged)+'\n'+JSON.stringify(pin)+'\n')
  }
  commit()
  function run(ok) {
    const verify = () => gate(['promote',pin.id,image,installed,zones,ledger,source])
    if (ok) assert.equal(verify(), ['PASS',pin.sha256,sha(previous),sha(JSON.stringify(pin))].join(' '))
    else assert.throws(verify)
  }
  return {dir,stage,source,marker,installed,image,ledger,pin,c,b,p,commit,run}
}

test('failure first, then repaired and independently re-pinned, including each missing journey', () => {
  const {c,commit,run} = fixture()
  for (const name of ["inline-access","cancel-folder-review","access-duration","restore-memory","restore-approvals","manual-api-outage","sovereign-return","no-silent-fallback","active-project-isolation","create-modify","governance-continuity","project-file-origin","draft-folder-return","draft-model-return","draft-detach","draft-back-in-flight","draft-status-retry","draft-expired-grant"])
    assert.ok(core.includes('ANT-195-'+name), name)
  assert.equal(core.length,70)
  const saved = c.journeys
  for (const j of saved) {
    c.journeys = saved.filter(x => x !== j)
    commit()
    run(false)
  }
  c.journeys = saved
  commit()
  run(true)
})

test('even a re-pinned receipt cannot omit mandatory controls', () => {
  const cases = [
    ({c}) => c.status = 'UNVERIFIED', ({c}) => c.runtime = 'mock', ({c}) => c.phase = 'post-install',
    ({c}) => c.incidents.wrong_root = 1, ({c}) => c.incidents.lost_history = false,
    ({pin,c}) => pin.reviewer = c.reviewer = 'skip',
    ({pin,c}) => pin.reviewer = c.reviewer = 'fail',
    ({pin,c}) => pin.reviewer = c.reviewer = 'spect',
    ({c,stage}) => {
      const file = join(stage,'PACKAGING-EVIDENCE.json')
      const pack = read(file).replace('"testCommand": false','"test\\u0043ommand": true, "testCommand": false')
      c.packaging_sha256 = store(file,pack)
    },
    ...[candidate,previous,baseline,'archived proof'].map(value => ({c,stage}) => {
      c.rollback_sha256 = store(join(stage,'evidence',sha(value)+'.bin'),value)
    }),
    ({c,stage}) => {
      const pack = read(join(stage,'PACKAGING-EVIDENCE.json'))
      c.rollback_sha256 = store(join(stage,'evidence',sha(pack)+'.bin'),pack)
    },
    ...[{subject_sha256:sha('another')},{status:'SKIP'},{evidence_sha256:sha('missing')}].map(changes =>
      ({c,stage}) => {
        const row = c.journeys[0]
        const raw = read(join(stage,'evidence',row.receipt_sha256+'.bin'))
        const repinned = JSON.stringify({...JSON.parse(raw),...changes})
        row.receipt_sha256 = store(join(stage,'evidence',sha(repinned)+'.bin'),repinned)
      }),
    ({c}) => c.profile = 'owner', ({c}) => c.migrated_from = sha(baseline), ({c}) => c.source = 'abc',
    ({c}) => c.predecessor_sha256 = sha(baseline), ({c}) => c.baseline_sha256 = sha(previous),
    ({pin}) => pin.expires_utc = asUtc(-1), ({pin}) => pin.at = asUtc(400), ({pin}) => pin.action = 'approve',
    ({pin,c}) => pin.reviewer = c.reviewer = 'builder', ({pin,c}) => pin.reviewer = c.reviewer = 'unknown',
    ({c}) => c.capabilities.shift(), ({c}) => c.concurrent = false, ({c}) => c.routes[0].build.tools.pop(),
    ({c}) => c.routes[0].plan.models = ['other'], ({c}) => c.routes.push(c.routes[0]),
    ({c}) => c.journeys.push(c.journeys[0]), ({c}) => c.journeys[1].status = 'UNVERIFIED',
    ({c}) => c.journeys[2].status = 'SKIP', ({c}) => c.journeys[2].status = 'FAIL',
    ({c}) => c.journeys[1].target = 'unknown', ({c}) => c.journeys[0].skip = true,
    ({c}) => c.journeys[1].receipt_sha256 = c.journeys[2].receipt_sha256,
    ({c}) => c.journeys[1].receipt_sha256 = sha('absent'), ({c}) => c.journeys[1].at = asUtc(-1000),
    ({c}) => c.breakage.at = c.journeys[0].at, ({c}) => c.breakage.status = 'PASS',
    ({c}) => c.rollback_sha256 = sha('absent'), ({p,c,stage}) => {
      p.evidence.testCommand = true
      c.packaging_sha256 = store(join(stage,'PACKAGING-EVIDENCE.json'), p)
    }
  ]
  const f = fixture()
  const original = structuredClone({c:f.c, pin:f.pin, p:f.p})
  const packaging = join(f.stage,'PACKAGING-EVIDENCE.json')
  const pristine = read(packaging)
  for (const mutate of cases) {
    for (const key of ['c','pin','p']) Object.assign(f[key],structuredClone(original[key]))
    store(packaging,pristine)
    f.commit()
    f.run(true)
    mutate(f)
    f.commit()
    try { f.run(false) } catch (error) { throw Error(String(mutate), { cause:error }) }
  }
})
test('protected pin, candidate bytes, receipts, stage, predecessor, baseline and reconciliation are independent', () => {
  for (const mutate of [
    f => store(join(f.stage,'evidence',f.c.native_pack_sha256+'.bin'),'substitute pack'),
    f => store(f.image,'changed'), f => store(f.installed,'changed'),
    f => store(join(f.stage,'continuity.json'),{...f.c,source:'3'.repeat(40)}),
    f => store(join(f.stage,'evidence',f.c.journeys[0].receipt_sha256+'.bin'),'other'),
    f => store(join(f.stage,'../RC-old/baseline.json'),{...f.b,installed:false}),
    f => store(join(f.stage,'DELIVERY-RECONCILIATION.md'),'changed'),
    f => store(f.ledger,JSON.stringify(f.pin)), f => store(f.ledger,read(f.ledger)+'{"action":"withdrawn"}\n'),
    f => store(f.ledger,read(f.ledger).replace('"action":"stage"','"action":"withdrawn","act\\u0069on":"stage"')),
    f => {store(join(f.stage,'zone-ledger.jsonl'),read(f.ledger));store(f.ledger,'{}\n')},
  ]) {
    const f = fixture()
    mutate(f)
    f.run(false)
  }
})

// Apply exact hunks in memory. Strip every operational path, relay, shortcut,
// process lookup and non-install verb before writing any synthetic script.
function isolatedSource() {
  const source = readFileSync('C:/Users/tonig/paige/ops/promote.ps1')
  assert.equal(sha(source),'5906dc97c135de6223dde47a815f37b527da708b95357d1557f3a67f38417cc2')
  const lines = source.toString().replaceAll('\r\n','\n').split('\n')
  const diff = read(join(import.meta.dirname,'promote.patch')).replaceAll('\r\n','\n').trimEnd().split('\n')
  let i=2, delta=0
  while (i<diff.length) {
    const [,line,length,,next] = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@/.exec(diff[i++])
    const old=[],fresh=[]
    while (i<diff.length && !diff[i].startsWith('@@')) {
      const part=diff[i++]
      if (!part.startsWith('+')) old.push(part.slice(1))
      if (!part.startsWith('-')) fresh.push(part.slice(1))
    }
    const offset=Number(line)-1+delta
    assert.equal(old.length,Number(length))
    assert.equal(fresh.length,Number(next))
    assert.deepEqual(lines.slice(offset,offset+old.length),old)
    lines.splice(offset,old.length,...fresh)
    delta+=fresh.length-old.length
  }
  // Retain the entire pre-existing governance refusal block unchanged.
  const original = source.toString().replaceAll('\r\n','\n')
  const start = original.indexOf('        # --- instruction reconciliation')
  const end = original.indexOf('        Write-Host ("  instruction reconciliation:',start)
  assert.ok(start >= 0 && end > start && lines.join('\n').includes(original.slice(start,end)))
  const evidenceStart = original.indexOf('        # --- evidence verification',end)
  const evidenceEnd = original.indexOf('        $live = LiveTarget',evidenceStart)
  assert.ok(evidenceStart > end && evidenceEnd > evidenceStart)
  const patched = lines.join('\n')
  const originalChecks = original.slice(evidenceStart,evidenceEnd)
  const currentChecks = patched.slice(patched.indexOf('        # --- evidence verification'),
    patched.indexOf('        $live = LiveTarget',patched.indexOf('        # --- evidence verification')))
  assert.equal(currentChecks.replace(/^.*REFUSED: unbound (?:evidence|report) path\..*\n/gm,''),originalChecks)
  const admission = patched.indexOf("$admission = Assert-Continuity 'promote'")
  assert.ok(admission > 0 && admission < patched.indexOf('Test-Path -LiteralPath $ep'))
  const script = lines.join('\n')
    .replace(/\$MAINLINE  = [\s\S]*?(?=function Get-H16)/,
      "$MAINLINE = Join-Path $PSScriptRoot 'installed.bin'\n$ROLLBACK = Join-Path $PSScriptRoot 'rollback'\n"+
      "$GOVSOURCE = Join-Path $PSScriptRoot 'AGENTS.md'\n"+
      "$CUSTODY = Join-Path $PSScriptRoot 'ZONES'\n$LEDGER = Join-Path $PSScriptRoot 'zone-ledger.jsonl'\n")
    .replace(/function Sync-FounderRelay[\s\S]*?(?=# Refuse any executable)/,"function Sync-FounderRelay { return 'fixture' }\n")
    .replace(/function LiveTarget[\s\S]*?(?=# Append-only)/,'function LiveTarget { return $MAINLINE }\n')
    .replace(/function Show-Status[\s\S]*?(?=# Serialize custody mutations)/,'')
    .replace(/switch \(\$Verb\) \{[\s\S]*?(?=    'promote' \{)/,'switch ($Verb) {\n')
    .replaceAll('Get-Process paige-desktop -EA SilentlyContinue','$null | Where-Object { $false }')
  assert.doesNotMatch(script,/C:\\Users|ScheduledTask|Get-Process|Start-Process|Remove-Item|WScript|env:LOCALAPPDATA/i)
  for (const action of ['promote','rollback']) {
    for (const receipt of ['proof','fresh']) {
      assert.equal(script.split("$"+receipt+" = Assert-Continuity '"+action+"'").length,2)
    }
  }
  return script
}
function lab() {
  const f = fixture()
  const script = join(f.dir,'simulated.ps1')
  store(script,isolatedSource())
  const deployed = join(f.dir,'scripts/ant195-release/continuity.mjs')
  mkdirSync(join(f.dir,'scripts/ant195-release'),{recursive:true})
  store(deployed,read(guard))
  for (const file of ['packaging-evidence.mjs','verify-packaging.mjs'])
    store(join(f.dir,'scripts',file),read(join(import.meta.dirname,'..',file)).replaceAll('\r\n','\n'))
  function invoke(verb,expected,option='fixture',settings={}) {
    const before = read(f.installed), history = read(f.ledger)
    const args = verb === 'promote' ? ['-Id',f.pin.id] : ['-To',short(verb)]
    const result = spawnSync('pwsh.exe',
      ['-NoProfile','-NonInteractive','-File',script,verb === 'promote' ? verb : 'rollback',...args,'-GoLive',option],
      { cwd:f.dir, encoding:'utf8', env:{...env,Path:process.env.Path,PATHEXT:'.EXE',...settings} })
    assert.equal(result.status,expected ? 0 : 1,result.stderr+' '+result.stdout)
    assert.equal(read(f.installed),expected ?? before)
    if (!expected) {
      assert.match(result.stderr,/REFUSED/)
      assert.equal(read(f.ledger),history)
    }
  }
  return {...f,invoke,deployed}
}
test('both patched write paths reject missing proof, forward rollback, bypass and tampering, then recover', () => {
  const f=lab()
  f.invoke(candidate)
  f.invoke(baseline)
  f.invoke('promote',null,' ')
  f.invoke('promote',null,'fixture',{NODE_OPTIONS:'--no-warnings'})
  const removed=f.c.journeys.pop()
  f.commit()
  f.invoke('promote')
  assert.equal(existsSync(join(f.dir,'rollback','paige-desktop.'+short(previous)+'.exe')),false)
  f.c.journeys.push(removed)
  f.commit()
  store(f.deployed,"console.log('PASS')")
  f.invoke('promote')
  store(f.deployed,read(guard))
  f.invoke('promote',candidate)
  f.invoke(previous)
  // Losing the forward source must not strand verified emergency recovery.
  renameSync(f.source, f.source+'.changed')
  f.invoke(baseline,baseline)
  f.invoke(candidate)
})
test('pre-deployment emergency restore needs protected exact installed baseline evidence', () => {
  const f=lab()
  const {at,zone,baseline_id,baseline_sha256,reviewer,predecessor_sha256}=f.pin
  store(f.ledger,JSON.stringify({action:'continuity-restore-review',at,zone,baseline_id,baseline_sha256,
    reviewer,predecessor_sha256,expires_utc:asUtc(1200)})+'\n')
  f.invoke(candidate)
  const approval = read(f.ledger)
  store(f.ledger, {...JSON.parse(approval), expires_utc:asUtc(-1)})
  f.invoke(baseline)
  store(f.ledger, approval)
  f.invoke(baseline,baseline)
})

test('OpenCode summary cannot stand in for receipts or contradict them', () => {
  const f = fixture()
  const file = join(f.stage,'PREINSTALL-CONTINUITY-GATE.json')
  const initial = read(file)
  for (const change of [
    s => s.cases.passed = 1, s => s.cases.skipped = 1, s => s.cases.unverified = 1,
    s => delete s.cases.failed, s => s.cases.total++, s => s.cases.failed = '0',
    s => s.independent_review = {}, s => s.independent_review.reviewer = 'builder',
    s => s.independent_review.report = sha('other'), s => s.candidate_id = 'RC-other',
    s => s.pack.sha256 = sha('other'), s => s.executed_at = asUtc(-200),
    s => s.evidence.pop(), s => s.evidence.reverse(), s => s.result = 'SKIP'
  ]) {
    const s = JSON.parse(initial)
    change(s)
    store(file,s)
    f.run(false)
  }
  for (const invalid of ['1e-999','-1e-999','-0','0.00','1e309','0e0']) {
    store(file,initial.replace('"skipped":0','"skipped":'+invalid))
    f.run(false)
  }
  store(file,initial.replace('"passed":','"Passed":1,"passed":'))
  f.run(false)
  store(file,initial)
  f.run(true)
  store(join(f.stage,'INSTALLATION-HOLD.txt'),'held')
  f.run(false)
})

test('both original hold and incomplete summary stop a simulated write with otherwise valid proof', () => {
  const f = lab()
  const file = join(f.stage,'PREINSTALL-CONTINUITY-GATE.json')
  const s = JSON.parse(read(file))
  store(file,{...s,cases:{total:s.cases.total,passed:1,failed:0,skipped:s.cases.total-1,unverified:0}})
  f.invoke('promote')
  store(file,s)
  store(join(f.stage,'INSTALLATION-HOLD.txt'),'held')
  f.invoke('promote')
})

test('changed packaging verifier refuses writing even with valid candidate, original succeeds', () => {
  const f=lab()
  const p=join(f.dir,'scripts','verify-packaging.mjs')
  const before=read(p)
  store(p,before+'// unexpected change')
  f.invoke('promote')
  store(p,before)
  f.invoke('promote',candidate)
})

test('a re-pinned invalid baseline or missing fallback cannot license promotion', () => {
  for (const change of [b=>b.installed=false,b=>b.sha256=sha(candidate)]) {
    const f=fixture()
    change(f.b)
    f.pin.baseline_sha256=f.c.baseline_sha256=store(join(f.dir,'ZONES','RC-old','baseline.json'),f.b)
    f.commit()
    f.run(false)
  }
  const f=fixture()
  const fallback=join(f.dir,'rollback','paige-desktop.'+short(baseline)+'.exe')
  f.run(true)
  renameSync(fallback,fallback+'.displaced')
  f.run(false)
  store(fallback,'damaged')
  f.run(false)
  store(fallback,baseline)
  f.run(true)
  store(join(f.dir,'ZONES','RC-old','INSTALLATION-HOLD.txt'),'unavailable')
  f.run(false)
})
test('a conflicting previous snapshot is preserved and the mainline is unchanged', () => {
  const f=lab()
  const p=join(f.dir,'rollback','paige-desktop.'+short(previous)+'.exe')
  store(p,'conflict')
  f.invoke('promote')
  assert.equal(read(p),'conflict')
})

test('stale or substituted governing authority cannot be fixed by a candidate declaration', () => {
  const f = fixture()
  const original = read(f.marker)
  const agreed = f.pin.governing_record_sha256
  f.run(true)
  store(f.source,'revised instructions')
  f.run(false)
  store(f.source,'fixture governance')
  store(f.marker, original.replace('customer experience first','another revision'))
  f.run(false)
  for (const invalid of [
    original.replace('4 (customer experience first)', '2 (Replica-to-delivery)').replace('-r4.md','-r2.md'),
    original.replace('4 (customer experience first)', '3 (conditional release-custody return)'),
    original.replace('-r4.md','-r2.md'),
    original.replace('04E22446540CE586D740AFC0F59AF9487A56B5590DCAFA9E762854C24050CCFB', sha('other historical record')),
    original.replace('4386FF6FE6F336686EBA312008947A7829E25135FB1CB9A0CC677AC5F93551E1',sha('other r1')),
    original.replace('DA3CCA1316ED7CD64EB08EC8FD85CF9E344E706611F1024DFB9CE9A943291650',sha('other r2')),
    original.replace('(recorded by r4)','(historical file)'),
    original.split('prior_revisions=')[0],
    original.replace('prior_revisions=', 'sha256='),
    original.replace(f.source, join(f.stage,'AGENTS.md')),
    original + 'sha256=' + sha('other') + '\n',
    original.replace('sha256=', 'sha256=0'),
    original.replace(f.pin.governing_sha256.toUpperCase(),sha('newer')),
  ]) {
    f.pin.governing_record_sha256 = store(f.marker, invalid)
    f.commit()
    f.run(false)
  }
  f.pin.governing_record_sha256 = agreed
  store(f.marker,original)
  f.commit()
  f.run(true)
  renameSync(f.marker,join(f.stage,'GOVERNING-REVISION.txt'))
  f.run(false)
})

test('governance requires real separate snapshot, case, boundary and failure evidence even after repinning', () => {
  const f = fixture()
  const clean = structuredClone(f.c)
  function changeReceipt(row, fields) {
    const proof = JSON.parse(read(join(f.stage,'evidence',row.receipt_sha256+'.bin')))
    const encoded = JSON.stringify({...proof,...fields})
    row.receipt_sha256 = store(join(f.stage,'evidence',sha(encoded)+'.bin'),encoded)
  }
  for (const mutate of [
    ir => ir.actual_instructions_snapshot_sha256 = sha('absent'),
    ir => ir.actual_instructions_snapshot_sha256 = f.c.native_pack_sha256,
    ir => ir.mandate_regression_cases = [],
    ir => ir.negative_boundary_cases = [],
    ir => ir.negative_boundary_cases[0].status = 'SKIP',
    ir => ir.negative_boundary_cases.push(ir.negative_boundary_cases[0]),
    ir => ir.reintroduction = f.c.breakage,
    ir => ir.reintroduction = ir.mandate_regression_cases[0],
    ir => changeReceipt(ir.reintroduction,{actual_instructions_snapshot_sha256:ir.actual_instructions_snapshot_sha256}),
    ir => changeReceipt(ir.mandate_regression_cases[0],{governing_sha256:sha('previous')}),
    ir => changeReceipt(ir.negative_boundary_cases[0],{actual_instructions_snapshot_sha256:sha('another')}),
    () => changeReceipt(f.c.journeys.find(j => j.id === 'ANT-195-governance-continuity'),
      {actual_instructions_snapshot_sha256:sha('another')}),
    () => f.c.governing_sha256 = sha('obsolete'),
  ]) {
    Object.assign(f.c,structuredClone(clean))
    mutate(f.c.instruction_reconciliation)
    f.commit()
    f.run(false)
  }
  Object.assign(f.c,clean)
  f.commit()
  f.run(true)
})

test('governance summary rejects ambiguous booleans, stale authority and incorrect counters', () => {
  const f = fixture()
  const file = join(f.stage,'PREINSTALL-CONTINUITY-GATE.json')
  const initial = read(file)
  for (const change of [
    ir => ir.governing_revision_confirmed = 'true',
    ir => ir.deliberate_reintroduction_detected = 1,
    ir => ir.deliberate_reintroduction_detected = false,
    ir => ir.actual_instructions_snapshot_sha256 = sha('different'),
    ir => ir.negative_boundary_cases.failed = '0',
    ir => ir.mandate_regression_cases.passed++,
    ir => ir.mandate_regression_cases.skipped = 1,
    ir => ir.negative_boundary_cases.unverified = 1,
    ir => delete ir.negative_boundary_cases.failed,
    (_,s) => s.governing_sha256 = sha('old'),
    (_,s) => delete s.instruction_reconciliation,
  ]) {
    const s = JSON.parse(initial)
    change(s.instruction_reconciliation,s)
    store(file,s)
    f.run(false)
  }
  store(file,initial.replace('"failed":0','"failed":1e-999'))
  f.run(false)
  store(file,initial)
  f.run(true)
})

test('patched promotion denies stale authority and substituted snapshots before backup, then permits restored evidence', () => {
  const f=lab()
  const file=join(f.stage,'PREINSTALL-CONTINUITY-GATE.json')
  const summary=JSON.parse(read(file))
  store(file,{...summary,governing_sha256:sha('old')})
  f.invoke('promote')
  store(file,summary)
  store(f.source,'changed despite unchanged marker')
  f.invoke('promote')
  store(f.source,'fixture governance')
  const proof=join(f.stage,'evidence',f.c.instruction_reconciliation.actual_instructions_snapshot_sha256+'.bin')
  const bytes=read(proof)
  store(proof,'substituted')
  f.invoke('promote')
  assert.equal(existsSync(join(f.dir,'rollback','paige-desktop.'+short(previous)+'.exe')),false)
  store(proof,bytes)
  f.invoke('promote',candidate)
})

test('retained operator provenance, complete checks and local evidence are bound to the protected review', () => {
  const f = fixture()
  const file = join(f.stage,'PREINSTALL-CONTINUITY-GATE.json')
  const valid = read(file)
  for (const change of [
    s=>s.source_commit='3'.repeat(40), s=>s.executor='different',
    s=>s.executor=s.independent_review.reviewer, s=>delete s.executor,
    s=>s.required_checks.push(s.required_checks[0]), s=>s.required_checks[0].status='fail',
    s=>s.required_checks.push({...s.required_checks[0],status:'FAIL'}),
    s=>s.evidence_artifacts.pop(), s=>s.evidence_artifacts.push(s.evidence_artifacts[0]),
    s=>s.evidence_artifacts[0].path=f.image, s=>s.evidence_artifacts[0].sha256=sha('other'),
    s=>s.independent_review.report_path=f.installed,
    s=>s.independent_review.report_sha256=sha('another report'),
    ...Array.from({length:7},(_,i)=>s=>s.required_checks.splice(i,1)),
  ]) {
    const s=JSON.parse(valid)
    change(s)
    store(file,s)
    f.run(false)
  }
  store(file,valid)
  f.run(true)
  for(const executor of [f.pin.reviewer,'unknown','']) {
    f.pin.executor=f.c.executor=executor
    f.commit()
    f.run(false)
  }
})

test('revision 4 patched operator denies substituted evidence paths before looking at them', () => {
  const f=lab()
  const file=join(f.stage,'PREINSTALL-CONTINUITY-GATE.json')
  const valid=read(file)
  const s=JSON.parse(valid)
  const proof=s.evidence_artifacts[0]
  const other=join(f.dir,'other.bin')
  store(other,read(proof.path))
  proof.path=other
  store(file,s)
  f.invoke('promote')
  store(file,valid)
  f.invoke('promote',candidate)
})
