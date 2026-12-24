import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanFiles, scanPath, type PackageFile, type ScanOptions } from '../src/index.ts';
import { main } from '../src/cli.ts';

const file = (name: string, text: string): PackageFile => ({ name, read: () => Buffer.from(text) });
const manifest = (fields: object) => file('manifest.json', JSON.stringify({ manifest_version: 3, name: 'x', version: '1', ...fields }));

/** The permissions reported as unused, for a manifest and the text of its scripts. */
function unused(fields: object, scripts: string | Record<string, string> = '', options?: ScanOptions): string[] {
  const files = typeof scripts === 'string' ? { 'bg.js': scripts } : scripts;
  const { findings, warnings } = scanFiles([manifest(fields), ...Object.entries(files).map(([n, t]) => file(n, t))], options);
  assert.deepEqual(findings, []);
  return warnings.filter((w) => w.rule === 'unused-permission').map((w) => w.match);
}

test('a permission whose API no script uses is a warning, placed in the manifest', () => {
  const text = '{\n  "manifest_version": 3,\n  "permissions": ["storage", "cookies"]\n}';
  const { findings, warnings } = scanFiles([file('manifest.json', text), file('bg.js', 'chrome.storage.local.get("a")')]);
  assert.deepEqual(findings, []);
  assert.equal(warnings.length, 1);
  const [w] = warnings;
  assert.deepEqual([w?.file, w?.line, w?.column, w?.match, w?.rule], ['manifest.json', 3, 30, 'cookies', 'unused-permission']);
  assert.match(w?.detail ?? '', /chrome\.cookies/);
  assert.match(w?.detail ?? '', /guess/);
  assert.match(w?.detail ?? '', /Purple Potassium/);
});

test('every way built code names an API counts as a use', () => {
  for (const code of [
    'chrome.cookies.get(a)',
    'browser.cookies.get(a)',
    'globalThis.chrome.cookies.get(a)',
    'e.chrome.cookies.get(a)',
    'typeof chrome<`u`&&chrome?.cookies?.get(a)',
    'chrome["cookies"].get(a)',
    "chrome?.['cookies'].get(a)",
    'chrome\n  .cookies\n  .get(a)',
    'const{cookies:c}=chrome;c.get(a)',
    'const { runtime, cookies } = chrome;\ncookies.get(a)',
    'var c=chrome;c.cookies.get(a)',
    'var b=globalThis.browser?.runtime?.id?globalThis.browser:globalThis.chrome;b.cookies.get(a)',
    '(function(c){c.cookies.get(a)})(chrome)',
    'const api=()=>chrome;api().cookies.get(a)',
    'const c=globalThis["chrome"];c.cookies.get(a)',
    'const api=window.browser||chrome;api["cookies"].get(a)',
    'const c=chrome\nc.cookies.get(a)',
    'const{chrome:e}=globalThis;e.cookies.get(a)',
    'const { chrome: e, document: d } = window;\ne.cookies.get(a)',
    'const{chrome}=globalThis;(({chrome:c})=>c.cookies.get(a))(self)',
  ]) {
    assert.deepEqual(unused({ permissions: ['cookies'] }, code), [], code);
    // and the check is alive on the same code: a permission that is not there is reported
    assert.deepEqual(unused({ permissions: ['alarms'] }, code), ['alarms'], code);
  }
});

test('dynamic access to the API object says nothing about what is used', () => {
  for (const code of [
    'chrome[name].get()',
    'chrome?.[n]()',
    'browser[ns].x()',
    'var _0x1a2b3c=chrome[_0x4d5e6f(1)]',
    // an alias read by a name that is a string in the code
    'const c=chrome;["cookies","storage"].forEach(n=>c[n].x())',
  ]) {
    assert.deepEqual(unused({ permissions: ['cookies'] }, code), [], code);
  }
  // in any file of the package
  assert.deepEqual(unused({ permissions: ['cookies'] }, { 'a.js': 'chrome[x]', 'b.js': 'chrome.runtime.id' }), []);
});

test('a name that only looks like dynamic access or an alias does not switch the check off', () => {
  for (const code of [
    'typeof chrome<"u"&&chrome.runtime.id',
    'if(typeof chrome=="object"&&chrome.runtime)x()',
    '"undefined"!=typeof chrome&&chrome.runtime',
    'if(void 0!==chrome&&chrome.runtime)x()',
    'chrome===null||chrome===void 0?void 0:chrome.runtime',
    'var icons={console:a,browser:tpt,person:b},m=new Map(Object.entries(icons))',
    'var support={chrome:"49",firefox:"52"}',
    'chrome["runtime"].id',
    'x=/^(chrome[-\\w]*|browser[\\d.]+|chrome[^/]):/.test(u)',
    'open("chrome://extensions");x="the browser, or chrome"',
  ]) {
    // `.history` on another object is no use of chrome.history when nothing holds the API object
    assert.deepEqual(unused({ permissions: ['history'] }, `${code};window.history.back()`), ['history'], code);
  }
  // ...and may be one when something does
  assert.deepEqual(unused({ permissions: ['history'] }, 'const c=chrome;w.history.search(q)'), []);
});

test("webextension-polyfill's table of API names is not a use of them", () => {
  const polyfill =
    'const apiMetadata={"alarms":{"clear":{"minArgs":0,"maxArgs":1}},cookies:{get:{minArgs:1,maxArgs:1}},' +
    '"storage":{"local":{"clear":{"minArgs":0}}}};module.exports=wrapAPIs(chrome);';
  assert.deepEqual(unused({ permissions: ['alarms', 'cookies', 'storage'] }, `${polyfill}n.default.storage.local.get()`), [
    'alarms',
    'cookies',
  ]);
});

test('permissions that are not a namespace of the same name', () => {
  const cases: [string, string][] = [
    ['nativeMessaging', 'chrome.runtime.connectNative("x")'],
    ['geolocation', 'navigator.geolocation.getCurrentPosition(f)'],
    ['clipboardWrite', 'document.execCommand("copy")'],
    ['clipboardRead', 'navigator.clipboard.readText()'],
    ['favicon', 'chrome.runtime.getURL("/_favicon/")'],
    ['unlimitedStorage', 'indexedDB.open("a",1)'],
    ['identity.email', 'chrome.identity.getProfileUserInfo(f)'],
    ['downloads.open', 'chrome.downloads.open(1)'],
    ['system.cpu', 'chrome.system.cpu.getInfo(f)'],
    ['webRequestBlocking', 'chrome.webRequest.onBeforeRequest.addListener(f,g,["blocking"])'],
    ['declarativeNetRequestWithHostAccess', 'chrome.declarativeNetRequest.updateDynamicRules(r)'],
    ['gcm', 'chrome.instanceID.getToken(o)'],
    ['notifications', 'self.registration.showNotification("a")'],
    ['tabs', 'chrome.windows.getAll({populate:true})'],
    ['tabs', 'chrome.runtime.onMessage.addListener((m,s)=>s.tab.url)'],
    ['tabs', 'chrome.runtime.onMessage.addListener((m,{tab:t})=>t.url)'],
    ['tabs', 'chrome.runtime.onMessage.addListener((m, { frameId, tab }) => tab.url)'],
    ['contextMenus', 'browser.menus.create(o)'],
  ];
  for (const [permission, code] of cases) {
    assert.deepEqual(unused({ permissions: [permission] }, code), [], code);
    assert.deepEqual(unused({ permissions: [permission] }, 'chrome.runtime.id'), [permission], permission);
  }
});

test('activeTab: any API that opens or reads the tab after a user gesture is a use', () => {
  for (const code of [
    'chrome.scripting.executeScript(o)',
    'chrome.tabs.captureVisibleTab()',
    'chrome.action.onClicked.addListener(f)',
    'chrome.contextMenus.onClicked.addListener(e=>fetch(e.srcUrl))',
    'chrome.commands.onCommand.addListener(f)',
    'chrome.omnibox.onInputEntered.addListener(f)',
  ]) {
    assert.deepEqual(unused({ permissions: ['activeTab'] }, code), [], code);
  }
  assert.deepEqual(unused({ permissions: ['activeTab'] }, 'chrome.action.setBadgeText(o);chrome.storage.local.get()'), ['activeTab']);
});

test('a manifest key that needs the permission is a use of it', () => {
  assert.deepEqual(unused({ permissions: ['sidePanel'], side_panel: { default_path: 'bg.js' } }), []);
  assert.deepEqual(unused({ permissions: ['storage'], storage: { managed_schema: 'bg.js' } }), []);
  assert.deepEqual(unused({ permissions: ['declarativeNetRequest'], declarative_net_request: { rule_resources: [] } }), []);
});

test('never reported: host patterns, permissions with nothing to look for, unknown names, entries that are not text', () => {
  const permissions = ['<all_urls>', 'https://*.example.com/*', 'background', 'somethingNew', '__proto__', 'constructor', 7, null, {}];
  assert.deepEqual(unused({ permissions }, 'chrome.runtime.id'), []);
  for (const bad of ['cookies', { 0: 'cookies' }, null, 3]) assert.deepEqual(unused({ permissions: bad }), []);
  assert.deepEqual(scanFiles([file('manifest.json', '{oops'), file('bg.js', '')]).warnings, []);
});

test('optional permissions are checked too, and a permission is reported once', () => {
  const fields = { permissions: ['cookies', 'cookies'], optional_permissions: ['history', 'cookies', 'bookmarks'] };
  assert.deepEqual(unused(fields, 'chrome.bookmarks.getTree()'), ['cookies', 'history']);
  const { warnings } = scanFiles([manifest(fields), file('bg.js', 'chrome.bookmarks.getTree()')]);
  assert.match(warnings[1]?.detail ?? '', /^optional_permissions asks for history/);
});

test('an optional permission the code asks for by name is used', () => {
  const code = "chrome.permissions.request({permissions:['management']})";
  assert.deepEqual(unused({ optional_permissions: ['management', 'history'] }, code), ['history']);
  // a required one is granted without asking, so its name proves nothing
  assert.deepEqual(unused({ permissions: ['management'] }, code), ['management']);
});

test('a Chrome App is no extension: nothing is said', () => {
  assert.deepEqual(unused({ permissions: ['geolocation'], app: { launch: { web_url: 'http://maps.example.com/' } } }), []);
});

test('a page and an excluded script count as uses; --allow leaves a permission out', () => {
  assert.deepEqual(unused({ permissions: ['cookies'] }, { 'popup.html': '<script>chrome.cookies.get(a)</script>' }), []);
  const vendor = { 'vendor/a.js': 'chrome.cookies.get(a)', 'bg.js': '' };
  assert.deepEqual(unused({ permissions: ['cookies'] }, vendor, { exclude: ['vendor/**'] }), []);
  assert.deepEqual(unused({ permissions: ['cookies'] }, vendor, { exclude: ['manifest.json'] }), []);
  assert.deepEqual(unused({ permissions: ['cookies', 'alarms'] }, '', { allow: ['cookies'] }), ['alarms']);
});

test('an excluded file is read only when a permission is left to look for', () => {
  let read = 0;
  const vendor: PackageFile = { name: 'vendor/a.js', read: () => (read++, Buffer.from('')) };
  scanFiles([manifest({ permissions: ['<all_urls>'] }), vendor], { exclude: ['vendor/**'] });
  scanFiles([manifest({ permissions: ['cookies'] }), file('a.js', 'chrome[x]'), vendor], { exclude: ['vendor/**'] });
  assert.equal(read, 0);
  scanFiles([manifest({ permissions: ['cookies'] }), vendor], { exclude: ['vendor/**'] });
  assert.equal(read, 1);
});

test('nothing is said about a package whose scripts cannot all be read', () => {
  // a script or a page the manifest names is missing
  assert.deepEqual(unused({ permissions: ['cookies'], background: { service_worker: 'gone.js' } }), []);
  assert.deepEqual(unused({ permissions: ['cookies'], action: { default_popup: 'gone.html' } }), []);
  // ...while a missing icon changes nothing
  assert.deepEqual(unused({ permissions: ['cookies'], icons: { 16: 'gone.png' } }), ['cookies']);
  // a source folder, not a build
  assert.deepEqual(unused({ permissions: ['cookies'] }, { 'src/bg.ts': 'chrome.cookies.get(a)', 'x.js': '' }), []);
  // scripts that hide their names
  assert.deepEqual(unused({ permissions: ['cookies'] }, "eval(function(p,a,c,k,e,r){return p}('0.1',2,2,'chrome|x'.split('|'),0,{}))"), []);
  const unreadable: PackageFile = {
    name: 'vendor/a.js',
    read: () => {
      throw new Error('Unsupported compression method 99');
    },
  };
  assert.deepEqual(scanFiles([manifest({ permissions: ['cookies'] }), unreadable], { exclude: ['vendor/**'] }).warnings, []);
});

test('hostile input is read in bounded time', () => {
  const n = 200_000;
  const started = performance.now();
  for (const text of [
    'chrome.'.repeat(n),
    'chrome '.repeat(n),
    `chrome${' '.repeat(n * 5)}`,
    `=${' '.repeat(100)}`.repeat(n / 10),
    '{,'.repeat(n * 2),
    'browser,'.repeat(n),
    '{cookies:{'.repeat(n),
    'a["chrome"'.repeat(n),
  ]) {
    unused({ permissions: ['cookies', 'activeTab', 'tabs', 'storage'] }, text);
  }
  const permissions = Array.from({ length: 100_000 }, (_, i) => (i % 2 ? 'cookies' : `p${i}`));
  assert.deepEqual(unused({ permissions }, ''), ['cookies']);
  assert.ok(performance.now() - started < 15_000, `took ${performance.now() - started} ms`);
});

function tempDir(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv3p-'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

function run(args: string[]) {
  let out = '';
  const code = main(args, { out: (s) => (out += s), err: (s) => (out += s) });
  return { code, out };
}

test('the CLI: exit code 0 and a warning level in every format, also with --fail-on-dynamic-code', () => {
  const dir = tempDir({
    'manifest.json': '{"manifest_version":3,"name":"x","version":"1","permissions":["cookies"]}',
    'bg.js': 'chrome.runtime.id',
  });
  for (const extra of [[], ['--fail-on-dynamic-code']]) {
    const text = run([dir, '--no-config', ...extra]);
    assert.equal(text.code, 0, text.out);
    assert.match(text.out, /1 warning\(s\): permissions with no use found/);
    assert.match(text.out, /manifest\.json:1:\d+ {2}cookies {2}\(permission that looks unused\)\n {6}permissions asks for cookies/);
    const github = run([dir, '--no-config', '--format', 'github', ...extra]);
    assert.equal(github.code, 0);
    assert.match(github.out, /^::warning .*title=Permissions%3A permission that looks unused::/m);
    const sarif = JSON.parse(run([dir, '--no-config', '--format', 'sarif', ...extra]).out) as {
      runs: { results: { ruleId: string; level: string }[] }[];
    };
    assert.deepEqual(
      sarif.runs[0]?.results.map((r) => [r.ruleId, r.level]),
      [['unused-permission', 'warning']]
    );
  }
  assert.equal(scanPath(dir).warnings.length, 1);
});
