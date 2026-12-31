// Read-only admission check for the two existing Z3 writes in promote.ps1.
// All path arguments come from the protected script. Never run candidate code.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const core = Object.freeze((
  'open-free open-bound add-list-free add-list-bound add-browse-free add-browse-bound ' +
  'add-non-git registry-picker retain-roots discover-target choose-target read approved-write ' +
  'terminal git non-git-scope active-navigate active-draft active-add approval-isolation ' +
  'capacity-admission close-reopen switch-chat switch-target restart upgrade remember-grant ' +
  'session-grant restore-drafts restore-history restore-work restore-receipts deny-access ' +
  'decline-remember revoke-one stale-binding wrong-binding interrupted-work failed-operation ' +
  'denied-operation isolate-chat isolate-tenant no-implicit-grant no-replay no-redirect keyboard ' +
  'compact accurate-access menus enabled-controls scope-parity model-parity ' +
  'inline-access cancel-folder-review access-duration restore-memory restore-approvals ' +
  'manual-api-outage sovereign-return no-silent-fallback active-project-isolation create-modify governance-continuity project-file-origin draft-folder-return draft-model-return draft-detach draft-back-in-flight draft-status-retry draft-expired-grant'
).split(' ').map(x => 'ANT-195-' + x))

const check = (ok, why) => { if (!ok) throw new Error(why) }
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const matches = (s, re) => typeof s === 'string' && re.test(s)
const hash = s => matches(s, /^[a-f0-9]{64}$/) && !/^0+$/.test(s)
const revision = s => matches(s, /^[a-f0-9]{40}$/) && !/^0+$/.test(s)
const id = s => matches(s, /^[a-z0-9][a-z0-9._-]{0,79}$/) &&
  !/^(unknown|none|null|unconfirmed|unverified|skip|skipped|pending|n-a|na|tbd|missing|mock|fail|failed)$/.test(s)
const label = s => matches(s, /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,31}$/) &&
  !/\.$|^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)/i.test(s)
function shape(o, keys) {
  check(o && typeof o === 'object' && !Array.isArray(o) &&
    Object.keys(o).sort().join(' ') === keys.split(' ').sort().join(' ') &&
    keys.split(' ').every(k => Object.hasOwn(o, k)), 'record fields')
}
function unique(a, predicate = id) {
  check(Array.isArray(a) && a.length > 0 && a.every(predicate) &&
    new Set(a).size === a.length, 'empty, duplicate or invalid identities')
  return a
}
function utc(s) {
  check(matches(s, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/) && Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString() === s.replace('Z', '.000Z'), 'invalid UTC')
  return Date.parse(s)
}
function bytes(file, expected) {
  const st = lstatSync(file)
  check(st.isFile() && st.nlink === 1 && st.size > 0 &&
    realpathSync.native(file).toLowerCase() === path.resolve(file).toLowerCase(), 'missing or redirected file')
  const buf = readFileSync(file)
  if (expected !== undefined) check(hash(expected) && digest(buf) === expected, 'artifact digest mismatch')
  return buf
}
const text = buf => new TextDecoder('utf-8', { fatal: true }).decode(buf)
// Existing PowerShell records are BOM/pretty/escaped JSON. Check decoded
// keys before accepting any last-key-wins semantics, including nested data.
function powershellJson(s) {
  const obj = JSON.parse(s)
  const scopes = []
  for (const [token] of s.matchAll(/"(?:\\.|[^"\\])*"\s*:|"(?:\\.|[^"\\])*"|[{}]/g)) {
    if (token === '{') scopes.push(new Set())
    else if (token === '}') scopes.pop()
    else if (token.endsWith(':')) {
      const name = JSON.parse(token.slice(0,-1)).toLowerCase()
      check(!scopes.at(-1).has(name), 'duplicate field')
      scopes.at(-1).add(name)
    }
  }
  return obj
}
function parse(s) {
  const obj = JSON.parse(s)
  check(JSON.stringify(obj) === s, 'noncanonical or ambiguous JSON')
  return obj
}
const record = (file, sha) => parse(text(bytes(file, sha)).trimEnd())
function artifact(dir, sha) {
  check(hash(sha), 'missing artifact')
  return bytes(path.join(dir, 'evidence', sha + '.bin'), sha)
}
function inventory(o) {
  unique(o.capabilities)
  check(typeof o.concurrent === 'boolean' && Array.isArray(o.routes), 'missing capacity or routes')
  unique(o.routes.map(r => r.id))
  for (const r of o.routes) {
    shape(r, 'id plan build')
    for (const mode of ['plan', 'build']) {
      shape(r[mode], 'models tools')
      unique(r[mode].models, x => matches(x, /^[a-z0-9][a-z0-9._:/-]{0,149}$/) &&
        x.split('/').every(part => id(part.replaceAll(':', '-'))))
      unique(r[mode].tools)
    }
  }
}
function required(b, c) {
  inventory(c)
  check(!b.concurrent || c.concurrent, 'concurrency removed')
  check(b.capabilities.every(x => c.capabilities.includes(x)), 'capability removed')
  for (const r of b.routes) {
    const cur = c.routes.find(x => x.id === r.id)
    for (const mode of ['plan', 'build']) for (const key of ['models', 'tools']) {
      check(cur && r[mode][key].every(x => cur[mode][key].includes(x)), 'qualified route surface lost')
    }
  }
  return new Set([...core, ...c.capabilities.map(x => 'ANT-195-cap-' + x),
    ...c.routes.flatMap(r => ['ANT-195-plan-' + r.id, 'ANT-195-build-' + r.id]),
    ...(c.concurrent ? ['ANT-195-concurrent-work'] : [])])
}

// Read the authority from the protected operator's directory, never from the
// candidate or an arbitrary path supplied inside the marker.
function governingRevision(ledger, source, pin) {
  const raw = bytes(path.join(path.dirname(ledger), 'GOVERNING-REVISION.txt'), pin.governing_record_sha256)
  const lines = text(raw).trimEnd().split(/\r?\n/)
  check(lines.length === 5 &&
    lines[0] === 'revision=2026-12-30 / governance reconciliation 4 (customer experience first)' &&
    /^sha256=[a-fA-F0-9]{64}$/.test(lines[1]) && lines[2] === 'source=' + source &&
    lines[3] === 'repo_copy=docs/governance/AGENTS-2026-12-30-r4.md' &&
    lines[4] === 'prior_revisions=r1 4386FF6FE6F336686EBA312008947A7829E25135FB1CB9A0CC677AC5F93551E1 (historical file); r2 DA3CCA1316ED7CD64EB08EC8FD85CF9E344E706611F1024DFB9CE9A943291650 (historical file); r3 04E22446540CE586D740AFC0F59AF9487A56B5590DCAFA9E762854C24050CCFB (recorded by r4)',
    'governing authority format')
  check(hash(pin.governing_sha256) && lines[1].slice(7).toLowerCase() === pin.governing_sha256,
    'stale governing revision')
  bytes(source, pin.governing_sha256)
}

function review(c, pin, b, dir, image, previous, staged) {
  shape(c, 'schema id sha256 source predecessor_sha256 baseline_sha256 reviewer executor authors status phase runtime windows webview profile migrated_from packaging_sha256 reconciliation_sha256 rollback_sha256 native_pack_sha256 governing_sha256 instruction_reconciliation capabilities routes concurrent journeys breakage incidents')
  check(c.schema === 'ANT-195-v1' && c.id === pin.id && c.sha256 === image &&
    c.source === pin.source && c.predecessor_sha256 === previous && c.baseline_sha256 === pin.baseline_sha256 &&
    c.reviewer === pin.reviewer && c.executor === pin.executor && JSON.stringify(c.authors) === JSON.stringify(pin.authors) &&
    c.status === 'PASS' && c.phase === 'pre-install' && c.runtime === 'windows-native' &&
    c.profile === 'isolated-representative' && c.migrated_from === previous &&
    matches(c.windows, /^\d+(\.\d+){2,3}$/) && matches(c.webview, /^\d+(\.\d+){3}$/), 'review identity or environment')
  check(hash(c.packaging_sha256) && hash(c.reconciliation_sha256), 'missing provenance')
  // PowerShell writes pretty JSON, possibly with BOM. Its exact bytes are pinned by the review.
  shape(c.incidents, 'wrong_root lost_drafts lost_history lost_work unauthorized_access unexplained_removals duplicate_effects unavailable_selection')
  check(Object.values(c.incidents).every(n => n === 0), 'customer regression')
  const p = powershellJson(text(bytes(path.join(dir, 'PACKAGING-EVIDENCE.json'), c.packaging_sha256)))
  shape(p, 'captured_utc sha256 source verifier evidence')
  const e = p.evidence
  shape(e, 'digest customProtocol mode frontend appTest libTest testCommand testGateway')
  check(p.sha256 === image && e.digest === image && p.verifier === 'scripts/packaging-evidence.mjs' &&
    typeof p.source === 'string' && p.source.length > 0 && p.source === staged.source &&
    e.mode === 'cargo:dev=false' && e.customProtocol === true && e.frontend === true &&
    ['appTest','libTest','testCommand','testGateway'].every(k => e[k] === false), 'release packaging')
  const doc = text(bytes(path.join(dir, 'DELIVERY-RECONCILIATION.md'), c.reconciliation_sha256))
  const tokens = new Set(doc.split(/[^A-Za-z0-9_.-]+/))
  check([image, previous, b.sha256, c.source, pin.reviewer].every(x => tokens.has(x)), 'delivery reconciliation')
  const since = utc(staged.at), until = utc(pin.at)
  check(utc(p.captured_utc) <= since, 'packaging after stage')
  const needed = required(b, c)
  // Executable identities may overlap (e.g. the baseline is the predecessor).
  // They cannot serve as evidence, and no proof may fill two distinct roles.
  const ir = c.instruction_reconciliation
  shape(ir, 'actual_instructions_snapshot_sha256 mandate_regression_cases negative_boundary_cases reintroduction')
  check(c.governing_sha256 === pin.governing_sha256, 'governing revision changed')
  const observed = new Set([image, previous, b.sha256])
  for (const proof of [pin.review_sha256, pin.baseline_sha256, c.rollback_sha256,
    c.packaging_sha256, c.reconciliation_sha256, c.native_pack_sha256, b.evidence_sha256,
    pin.governing_record_sha256, pin.governing_sha256, ir.actual_instructions_snapshot_sha256]) {
    check(hash(proof) && !observed.has(proof), 'reused root evidence')
    observed.add(proof)
  }
  artifact(dir, c.native_pack_sha256)
  artifact(dir, c.rollback_sha256)
  artifact(dir, pin.governing_sha256)
  artifact(dir, ir.actual_instructions_snapshot_sha256)
  function receipt(row, status, governed = false) {
    shape(row, 'id status action target receipt_sha256 at')
    check(row.status === status && id(row.action) && id(row.target) &&
      (status === 'FAIL' || utc(row.at) >= since) && utc(row.at) <= until, 'journey result, scope or timing')
    check(!observed.has(row.receipt_sha256), 'reused evidence')
    // The custodian's normalized observation points to the original, opaque
    // native evidence. A failed negative operation can be a PASS for its test.
    const proof = parse(text(artifact(dir, row.receipt_sha256)).trimEnd())
    shape(proof, 'id status action target at subject_sha256 evidence_sha256' +
      (governed ? ' governing_sha256 actual_instructions_snapshot_sha256' : ''))
    if (governed) {
      const snap = proof.actual_instructions_snapshot_sha256
      check(proof.governing_sha256 === pin.governing_sha256, 'wrong instruction revision')
      if (status === 'PASS') {
        check(snap === ir.actual_instructions_snapshot_sha256, 'wrong runtime instructions')
      } else {
        // The deliberately regressed runtime must show different instructions.
        check(!observed.has(snap) && snap !== row.receipt_sha256 && snap !== proof.subject_sha256,
          'missing regressed instruction snapshot')
        artifact(dir, snap)
        observed.add(snap)
      }
    }
    check(['id','status','action','target','at'].every(k => proof[k] === row[k]) &&
      hash(proof.subject_sha256) && (status === 'FAIL' || proof.subject_sha256 === image) &&
      !observed.has(proof.evidence_sha256) && proof.evidence_sha256 !== proof.subject_sha256,
      'wrong receipt subject or outcome')
    artifact(dir, proof.evidence_sha256)
    observed.add(proof.evidence_sha256)
    observed.add(row.receipt_sha256)
  }
  check(Array.isArray(c.journeys), 'journeys absent')
  for (const row of c.journeys) {
    check(needed.delete(row.id), 'duplicate or unexpected journey')
    receipt(row, 'PASS', row.id === 'ANT-195-governance-continuity')
  }
  check(needed.size === 0, 'required journey absent')
  for (const [group, prefix] of [[ir.mandate_regression_cases, 'mandate-'],
    [ir.negative_boundary_cases, 'boundary-']]) {
    check(Array.isArray(group), 'missing instruction tests')
    unique(group.map(row => row.id), name => typeof name === 'string' && name.startsWith(prefix) &&
      id(name.slice(prefix.length)))
    for (const row of group) receipt(row, 'PASS', true)
  }
  receipt(ir.reintroduction, 'FAIL', true)
  check(ir.mandate_regression_cases.some(row => row.id === ir.reintroduction.id &&
    row.action === ir.reintroduction.action && row.target === ir.reintroduction.target &&
    utc(row.at) > utc(ir.reintroduction.at)), 'no matching mandate regression')
  receipt(c.breakage, 'FAIL')
  check(c.journeys.some(j => j.id === c.breakage.id && j.action === c.breakage.action &&
    j.target === c.breakage.target && utc(j.at) > utc(c.breakage.at)), 'missing failing-first reproduction')
}

function noHold(dir) {
  // Refuse even unreadable markers. Only an absent marker allows evaluation.
  try { lstatSync(path.join(dir, 'INSTALLATION-HOLD.txt')) }
  catch (e) { if (e.code === 'ENOENT') return; throw e }
  throw new Error('installation hold')
}

// OpenCode's existing summary must describe the SAME individually verified observations.
// All fields are determined by the protected verifier and the custodian-pinned record.
function summary(dir, c, pin) {
  noHold(dir)
  const raw = text(bytes(path.join(dir, 'PREINSTALL-CONTINUITY-GATE.json')))
  // JSON.parse rounds tiny fractions to zero. Require unsigned integer tokens before conversion.
  const unquoted = raw.replace(/"(?:\\.|[^"\\])*"|true|false|null/g, ' ')
  for (const [token] of unquoted.matchAll(/[-+.eE0-9]+/g)) {
    check(/^(0|[1-9][0-9]*)$/.test(token) && Number.isSafeInteger(Number(token)), 'invalid counter')
  }
  const s = powershellJson(raw)
  shape(s, 'candidate_id artifact_sha256 result pack cases executed_at independent_review evidence governing_sha256 instruction_reconciliation source_commit executor evidence_artifacts required_checks')
  check(s.source_commit === pin.source && s.executor === pin.executor, 'wrong summary provenance')
  const requiredChecks = new Set(['candidate_identity','instruction_reconciliation','mandate_regression',
    'negative_boundaries','capability_preservation','migration','independent_review'])
  check(Array.isArray(s.required_checks), 'missing required checks')
  for (const row of s.required_checks) {
    shape(row, 'id status')
    check(requiredChecks.delete(row.id) && row.status === 'PASS', 'unexpected or incomplete check')
  }
  check(requiredChecks.size === 0, 'missing check')
  const governance = c.instruction_reconciliation
  const allPassed = [...c.journeys, ...governance.mandate_regression_cases, ...governance.negative_boundary_cases]
  const artifacts = new Set([c.native_pack_sha256, c.rollback_sha256, c.governing_sha256,
    governance.actual_instructions_snapshot_sha256, c.breakage.receipt_sha256,
    governance.reintroduction.receipt_sha256, ...allPassed.map(row => row.receipt_sha256)])
  check(Array.isArray(s.evidence_artifacts), 'missing evidence paths')
  for (const row of s.evidence_artifacts) {
    shape(row, 'path sha256')
    // Only paths already read and verified from the pinned review are eligible.
    check(artifacts.delete(row.sha256) && row.path === path.join(dir, 'evidence', row.sha256 + '.bin'),
      'unreviewed evidence path')
  }
  check(artifacts.size === 0, 'incomplete artifact inventory')
  const ir = s.instruction_reconciliation
  shape(ir, 'governing_revision_confirmed actual_instructions_snapshot_sha256 mandate_regression_cases negative_boundary_cases deliberate_reintroduction_detected')
  check(s.governing_sha256 === pin.governing_sha256 && ir.governing_revision_confirmed === true &&
    ir.deliberate_reintroduction_detected === true &&
    ir.actual_instructions_snapshot_sha256 === c.instruction_reconciliation.actual_instructions_snapshot_sha256,
    'inconsistent instruction reconciliation')
  for (const key of ['mandate_regression_cases','negative_boundary_cases']) {
    const counts = ir[key], total = c.instruction_reconciliation[key].length
    shape(counts, 'total passed failed skipped unverified')
    check(counts.total === total && counts.passed === total && counts.failed === 0 &&
      counts.skipped === 0 && counts.unverified === 0, 'inconsistent instruction results')
  }
  shape(s.pack, 'name sha256')
  shape(s.cases, 'total passed failed skipped unverified')
  shape(s.independent_review, 'reviewer report report_path report_sha256')
  check(s.independent_review.report_path === path.join(dir, 'continuity.json') &&
    s.independent_review.report_sha256 === pin.review_sha256, 'wrong review report')
  const count = c.journeys.length
  check(s.candidate_id === pin.id && s.artifact_sha256 === pin.sha256 && s.result === 'PASS' &&
    s.pack.name === 'ANT-195-v1' && s.pack.sha256 === c.native_pack_sha256 &&
    s.cases.total === count && s.cases.passed === count && s.cases.failed === 0 &&
    s.cases.skipped === 0 && s.cases.unverified === 0 &&
    utc(s.executed_at) === Math.max(...allPassed.map(j => utc(j.at))) &&
    s.independent_review.reviewer === pin.reviewer && s.independent_review.report === pin.review_sha256 &&
    Array.isArray(s.evidence) && s.evidence.length === count &&
    c.journeys.every((row, i) => s.evidence[i] === row.receipt_sha256), 'inconsistent installation summary')
}

export function gate([verb, build, imagePath, mainline, zones, ledger, source, ...extra]) {
  const promote = verb === 'promote'
  check(!extra.length && (promote ? label(build) : verb === 'rollback' && /^[0-9a-fA-F]{16}$/.test(build)),
    'invalid operation')
  const image = digest(bytes(imagePath)), previous = digest(bytes(mainline))
  check(image !== previous, 'unchanged mainline')
  const lines = text(bytes(ledger)).trimEnd().split(/\r?\n/)
  const rows = lines.map(powershellJson)
  // Do not fall back to an older authorization after revocation, staging or an interrupted write.
  let ix = rows.length - 1
  if (!promote) while (ix >= 0 && ['stage', 'relay-sync'].includes(rows[ix].action)) ix--
  let pin = rows[ix], restore = false
  if (!promote && ['promote', 'promote-intent'].includes(pin.action)) {
    check(pin.zone === 'Z3' && pin.candidate_sha256 === previous && hash(pin.continuity_pin), 'outgoing install')
    const intent = pin
    if (pin.action === 'promote') {
      ix--
      check(rows[ix].action === 'promote-intent' && rows[ix].continuity_pin === intent.continuity_pin &&
        rows[ix].candidate_sha256 === previous, 'installation intent')
    }
    ix--
    check(digest(lines[ix]) === intent.continuity_pin, 'restore pin mismatch')
    restore = true
  }
  pin = parse(lines[ix])
  const forwardPin = promote || restore
  shape(pin, 'action at zone baseline_id baseline_sha256 reviewer predecessor_sha256' +
    (forwardPin ? ' id sha256 source authors executor review_sha256 expires_utc governing_sha256 governing_record_sha256' : ' expires_utc'))
  check(pin.action === (forwardPin ? 'continuity-review' : 'continuity-restore-review') &&
    pin.zone === 'Z3' && id(pin.reviewer) && label(pin.baseline_id) && hash(pin.baseline_sha256) &&
    utc(pin.at) <= Date.now(), 'protected custody record')
  const baseDir = path.join(zones, pin.baseline_id)
  noHold(baseDir)
  const b = record(path.join(baseDir, 'baseline.json'), pin.baseline_sha256)
  shape(b, 'schema id sha256 source status installed reviewer authors evidence_sha256 capabilities routes concurrent')
  check(b.schema === 'ANT-195-baseline-v1' && b.id === pin.baseline_id && b.status === 'PASS' &&
    b.installed === true && id(b.reviewer) && !unique(b.authors).includes(b.reviewer) &&
    revision(b.source) && hash(b.sha256), 'qualified baseline')
  inventory(b)
  check(![image,previous,b.sha256,pin.baseline_sha256].includes(b.evidence_sha256), 'reused baseline proof')
  artifact(baseDir, b.evidence_sha256)
  if (!restore) check(utc(pin.expires_utc) > Date.now(), 'expired authority')
  if (promote) {
    governingRevision(ledger, source, pin)
    check(pin.id === build && build.toLowerCase() !== b.id.toLowerCase() && pin.sha256 === image &&
      pin.predecessor_sha256 === previous && revision(pin.source) && hash(pin.review_sha256) &&
      id(pin.executor) && pin.executor !== pin.reviewer && !unique(pin.authors).includes(pin.reviewer),
      'stale or conflicting review')
    // The promoter snapshots and verifies the full outgoing digest before writing.
    // A different known-good installation must already be recoverable.
    check(b.sha256 !== image, 'cannot use candidate for recovery')
    if (b.sha256 !== previous) {
      const recovery = path.join(path.dirname(mainline), 'rollback',
        'paige-desktop.' + b.sha256.slice(0, 16).toUpperCase() + '.exe')
      bytes(recovery, b.sha256)
    }
    const dir = path.join(zones, build)
    check(path.resolve(imagePath) === path.resolve(dir, 'paige-desktop.exe'), 'unexpected staged path')
    const staged = rows.slice(0, ix).findLast(row => row.zone === 'Z2' && row.action === 'stage' && row.id === build)
    check(staged && staged.hash === image.slice(0, 16).toUpperCase() && utc(staged.at) <= utc(pin.at), 'stage receipt')
    const reviewed = record(path.join(dir, 'continuity.json'), pin.review_sha256)
    review(reviewed, pin, b, dir, image, previous, staged)
    summary(dir, reviewed, pin)
  } else {
    // Emergency recovery is to the exact independently qualified prior installation only.
    check(b.installed && image === b.sha256 && image.startsWith(build.toLowerCase()) &&
      (restore ? pin.sha256 : pin.predecessor_sha256) === previous, 'not a known-good recovery')
  }
  if (!restore) check(utc(pin.expires_utc) > Date.now(), 'expired during verification')
  return ['PASS', image, previous, digest(lines[ix])].join(' ')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(gate(process.argv.slice(2)))
  } catch {
    console.error('REFUSED: pre-install continuity custody or evidence did not verify.')
    process.exitCode = 1
  }
}
