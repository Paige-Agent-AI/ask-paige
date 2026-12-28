import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = name => readFileSync(new URL('../src-tauri/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const config = JSON.parse(read('tauri.conf.json'));
const release = JSON.parse(read('tauri.windows-release.conf.json'));
assert.equal(release.bundle.windows?.nsis?.template, './windows/installer.nsi', 'use the versioned Windows installer');
const template = read(release.bundle.windows.nsis.template);

const defines = new Map([...template.matchAll(/^!define (\w+) "([^"]*)"/gm)].map(m => [m[1], m[2]]));
const expand = text => text.replace(/\$\{(\w+)\}/g, (ref, name) => defines.has(name) ? expand(defines.get(name)) : ref)
  .replaceAll('{{product_name}}', config.productName).replaceAll('{{main_binary_name}}', config.mainBinaryName);
const lines = text => text.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith(';'));
function block(start, end) {
  const offset = template.indexOf(start);
  assert.ok(offset >= 0 && template.indexOf(end, offset) > offset, start);
  return lines(template.slice(offset + start.length, template.indexOf(end, offset)));
}

test('one NSIS identity, new display branding, unchanged app and binary IDs', () => {
  assert.equal(config.identifier, 'com.paige.desktop');
  assert.equal(config.mainBinaryName, 'paige-desktop');
  assert.equal(config.productName, 'Ask PAIGE');
  assert.equal(config.bundle.publisher, 'PAIGE AGENT AI INC');
  assert.equal(release.bundle.windows.nsis.installMode ?? config.bundle.windows?.nsis?.installMode ?? 'currentUser', 'currentUser');
  assert.equal(expand('${UNINSTKEY}'), 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PAIGE Desktop');
  assert.equal(expand('${MANUPRODUCTKEY}'), 'Software\\paige\\PAIGE Desktop');
  for (const line of [
    'ReadRegStr $R1 SHCTX "${UNINSTKEY}" "UninstallString"',
    'WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${PRODUCTNAME}"',
    'WriteRegStr SHCTX "${UNINSTKEY}" "Publisher" "${MANUFACTURER}"',
    'WriteRegStr SHCTX "${MANUPRODUCTKEY}" "" $INSTDIR',
    'DeleteRegKey HKCU "${UNINSTKEY}"',
  ]) assert.ok(lines(template).includes(line), line);
});

test('fresh, custom legacy, repeated and explicit /D install paths', () => {
  const init = block('Function .onInit', 'FunctionEnd');
  const guard = init.indexOf('${If} $INSTDIR == "${PLACEHOLDER_INSTALL_DIR}"');
  const fallback = init.findIndex(line => line.startsWith('StrCpy $INSTDIR "$LOCALAPPDATA\\'));
  const restore = init.indexOf('Call RestorePreviousInstallLocation');
  assert.ok(guard >= 0 && guard < fallback && fallback < restore);
  assert.equal(init[restore + 1], '${EndIf}');
  assert.deepEqual(block('Function RestorePreviousInstallLocation', 'FunctionEnd'), [
    'ReadRegStr $4 SHCTX "${MANUPRODUCTKEY}" ""', 'StrCmp $4 "" +2 0', 'StrCpy $INSTDIR $4',
  ]);
  const location = (registry, explicit) => explicit || registry.get(expand('${MANUPRODUCTKEY}')) ||
    expand(init[fallback].split('"')[1]);
  const registry = new Map();
  assert.equal(location(registry), '$LOCALAPPDATA\\Ask PAIGE');
  registry.set('Software\\paige\\PAIGE Desktop', 'D:\\Custom Location\\PAIGE Desktop');
  assert.equal(location(registry), 'D:\\Custom Location\\PAIGE Desktop');
  assert.equal(location(registry, 'E:\\Chosen'), 'E:\\Chosen');
  registry.set(expand('${MANUPRODUCTKEY}'), location(registry));
  assert.equal(location(registry), 'D:\\Custom Location\\PAIGE Desktop');
});

const install = block('Section Install\n', 'SectionEnd');
const uninstall = block('Section Uninstall\n', 'SectionEnd');
for (const [folder, name] of [['$DESKTOP', 'Desktop'], ['$SMPROGRAMS', 'StartMenu']]) {
  test(name + ' migrates before optional creation, honors /UPDATE and /NS, guards uninstall', () => {
    const migrate = install.indexOf('!insertmacro PaigeShortcut "' + folder + '" "migrate"');
    assert.ok(migrate >= 0 && migrate < install.indexOf('Call CreateOrUpdate' + name + 'Shortcut'));
    const fn = block('Function CreateOrUpdate' + name + 'Shortcut\n', 'FunctionEnd');
    assert.deepEqual(fn.slice(0, 4), ['${If} $UpdateMode = 1', '${OrIf} $NoShortcutMode = 1', 'Return', '${EndIf}']);
    assert.ok(fn.includes('!insertmacro PaigeShortcut "' + folder + '" "create"'));
    const cleanup = uninstall.indexOf('!insertmacro PaigeRemoveLegacyShortcut "' + folder + '"');
    const guard = uninstall.indexOf('${If} $UpdateMode <> 1');
    assert.ok(guard >= 0 && cleanup > guard && cleanup < uninstall.indexOf('${EndIf}', guard));
  });
}

// Offline contract only. Interpret the two small link macros against an in-memory
// folder. Reject unfamiliar instructions so a template change cannot silently pass.
const oldName = 'PAIGE Desktop.lnk', newName = 'Ask PAIGE.lnk';
const target = '$INSTDIR\\paige-desktop.exe';
const other = 'D:\\Unrelated\\paige-desktop.exe';
function exercise(links, action, failRename = false) {
  const source = action === 'uninstall' ? '!macro PaigeRemoveLegacyShortcut folder\n' : '!macro PaigeShortcut folder action\n';
  const active = [true];
  let match, error = false;
  for (const raw of block(source, '!macroend')) {
    const line = expand(raw.replaceAll('${folder}\\', '').replaceAll('${action}', action));
    const args = [...line.matchAll(/"([^"]*)"/g)].map(m => m[1]);
    if (line === '${IfNot} ${FileExists} "Ask PAIGE.lnk"') active.push(!links.has(newName));
    else if (line === '${If} $0 = 1') active.push(match);
    else if (line === '${If} ${Errors}') active.push(error);
    else if (line === '${IfNot} ${Errors}') active.push(!error);
    else if (line === '${ElseIf} "' + action + '" == "create"') active.push(!active.pop() && action === 'create');
    else if (line === '${EndIf}') active.pop();
    else if (!active.every(Boolean)) continue;
    else if (line.startsWith('!insertmacro IsShortcutTarget ')) match = links.get(args[0]) === args[1];
    else if (line === 'Pop $0') assert.equal(typeof match, 'boolean');
    else if (line.startsWith('Rename ')) {
      assert.equal(links.has(args[1]), false, 'cannot replace an occupied shortcut');
      error = failRename;
      if (!error) {
        links.set(args[1], links.get(args[0]));
        links.delete(args[0]);
      }
    } else if (line === 'ClearErrors') error = false;
    else if (line.startsWith('CreateShortcut ')) {
      assert.equal(links.has(args[0]), false, 'cannot overwrite a shortcut');
      links.set(args[0], args[1]);
    } else if (line.startsWith('Delete ')) links.delete(args[0]);
    else if (line.startsWith('!insertmacro UnpinShortcut ') || line.startsWith('!insertmacro SetLnkAppUserModelId ')) {
      assert.equal(links.get(args[0]), target);
    } else if (!line.startsWith('DetailPrint ')) assert.fail('Unhandled instruction ' + line);
  }
  assert.deepEqual(active, [true]);
}

for (const [scenario, before, expected, failRename] of [
  ['absent on update', [], []],
  ['owned legacy', [[oldName, target]], [[newName, target]]],
  ['unrelated legacy', [[oldName, other]], [[oldName, other]]],
  ['occupied destination', [[oldName, target], [newName, other]], [[oldName, target], [newName, other]]],
  ['occupied current only', [[newName, other]], [[newName, other]]],
  ['rename failed', [[oldName, target]], [[oldName, target]], true],
]) {
  test('shortcut migration and repeat install — ' + scenario, () => {
    const links = new Map(before);
    exercise(links, 'migrate', failRename);
    assert.deepEqual(links, new Map(expected));
    exercise(links, 'create', failRename);
    exercise(links, 'create', failRename);
    const after = new Map(expected);
    if (!after.has(newName) && !failRename) after.set(newName, target);
    assert.deepEqual(links, after);
  });
}
test('legacy cleanup only removes an exact target match', () => {
  for (const value of [target, other]) {
    const links = new Map([[oldName, value], [newName, other]]);
    exercise(links, 'uninstall');
    assert.equal(links.get(oldName), value === other ? other : undefined);
    assert.equal(links.get(newName), other);
  }
});
test('an unregistered workstation cannot be overwritten or duplicated by the installer', () => {
  const init = block('Function .onInit', 'FunctionEnd');
  const check = init.indexOf('${If} ${FileExists} "$LOCALAPPDATA\\PaigeDesktop\\ant174\\${MAINBINARYNAME}.exe"');
  assert.ok(check > init.indexOf('Call RestorePreviousInstallLocation'));
  assert.deepEqual(init.slice(check+1,check+6), [
    'ReadRegStr $4 SHCTX "${MANUPRODUCTKEY}" ""',
    'ReadRegStr $5 SHCTX "${UNINSTKEY}" "UninstallString"',
    '${If} $4 != "$LOCALAPPDATA\\PaigeDesktop\\ant174"',
    '${OrIf} $5 == ""', '${OrIf} $INSTDIR != $4'
  ]);
  assert.deepEqual(init.slice(check+7,check+11), ['SetErrorLevel 2', 'Abort', '${EndIf}', '${EndIf}']);
});
