import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkManifestFiles, scanFiles, scanPath, type PackageFile } from '../src/index.ts';
import { main } from '../src/cli.ts';
import { makeZip } from './helpers.ts';

const files = (entries: Record<string, string>): PackageFile[] =>
  Object.entries(entries).map(([name, text]) => ({ name, read: () => text }));

const check = (manifest: object, names: string[], at = 'manifest.json') =>
  checkManifestFiles(JSON.stringify(manifest, null, 2), at, names).map((f) => [f.rule, f.match]);

test('reports every kind of file a manifest names that is not in the package', () => {
  const manifest = {
    manifest_version: 3,
    default_locale: 'en',
    background: { service_worker: 'bg.js' },
    action: { default_popup: 'popup.html', default_icon: { 16: 'icons/a16.png', 32: 'icons/a32.png' } },
    icons: { 128: 'icons/128.png' },
    options_page: 'options.html',
    options_ui: { page: 'settings.html' },
    devtools_page: 'devtools.html',
    side_panel: { default_path: 'panel.html' },
    chrome_url_overrides: { newtab: 'newtab.html' },
    sandbox: { pages: ['sandbox.html'] },
    content_scripts: [{ matches: ['<all_urls>'], js: ['cs.js'], css: ['cs.css'] }],
    web_accessible_resources: [{ resources: ['inject.js'], matches: ['<all_urls>'] }],
    declarative_net_request: { rule_resources: [{ id: 'r', enabled: true, path: 'rules.json' }] },
  };
  assert.deepEqual(check(manifest, ['manifest.json', 'icons/a16.png']), [
    ['missing-file', '_locales/en/messages.json'],
    ['missing-file', 'icons/128.png'],
    ['missing-file', 'bg.js'],
    ['missing-file', 'popup.html'],
    ['missing-file', 'icons/a32.png'],
    ['missing-file', 'options.html'],
    ['missing-file', 'settings.html'],
    ['missing-file', 'devtools.html'],
    ['missing-file', 'panel.html'],
    ['missing-file', 'newtab.html'],
    ['missing-file', 'sandbox.html'],
    ['missing-file', 'cs.js'],
    ['missing-file', 'cs.css'],
    ['missing-file', 'inject.js'],
    ['missing-file', 'rules.json'],
  ]);
});

test('reads Manifest V2 forms too', () => {
  const manifest = {
    manifest_version: 2,
    background: { scripts: ['a.js', 'b.js'], page: 'bg.html' },
    browser_action: { default_popup: 'popup.html', default_icon: 'icon.png' },
    page_action: { default_icon: { 19: 'pa.png' } },
    web_accessible_resources: ['res.js'],
  };
  assert.deepEqual(check(manifest, ['manifest.json', 'a.js', 'popup.html']), [
    ['missing-file', 'b.js'],
    ['missing-file', 'bg.html'],
    ['missing-file', 'icon.png'],
    ['missing-file', 'pa.png'],
    ['missing-file', 'res.js'],
  ]);
});

test('a name that differs only in case is a case mismatch, naming the file the package has', () => {
  const found = checkManifestFiles(
    JSON.stringify({ background: { service_worker: 'Background.js' }, icons: { 16: 'img/icon.png' } }),
    'manifest.json',
    ['manifest.json', 'background.js', 'IMG/Icon.png']
  );
  assert.deepEqual(
    found.map((f) => [f.rule, f.match]),
    [
      ['case-mismatch', 'img/icon.png'],
      ['case-mismatch', 'Background.js'],
    ]
  );
  assert.match(found[0]?.detail ?? '', /IMG\/Icon\.png/);
  assert.match(found[1]?.detail ?? '', /background\.service_worker names Background\.js, but the package has background\.js/);
});

test('paths: a leading slash or ./, a query or fragment, .. segments, a manifest in a subfolder', () => {
  const manifest = {
    background: { service_worker: '/bg.js' },
    action: { default_popup: './popup.html?tab=1#top' },
    options_page: 'pages/../options.html',
  };
  assert.deepEqual(check(manifest, ['ext/manifest.json', 'ext/bg.js', 'ext/popup.html', 'ext/options.html'], 'ext/manifest.json'), []);
  assert.deepEqual(check(manifest, ['ext/manifest.json', 'bg.js', 'popup.html', 'options.html'], 'ext/manifest.json'), [
    ['missing-file', '/bg.js'],
    ['missing-file', './popup.html?tab=1#top'],
    ['missing-file', 'pages/../options.html'],
  ]);
});

test('leaves out what is not a file of the package: globs, addresses, messages, node_modules, folders', () => {
  const manifest = {
    default_locale: 'en',
    icons: { 16: '__MSG_icon__' },
    options_page: 'https://example.com/options.html',
    content_scripts: [{ js: ['node_modules/x/index.js'] }],
    web_accessible_resources: [{ resources: ['images/*', '*.png', 'assets/', 'data:x'] }, 'not-an-object-in-mv3'],
    background: { service_worker: 42 },
    action: { default_icon: null },
  };
  assert.deepEqual(check(manifest, ['manifest.json', '_locales/en/messages.json', 'not-an-object-in-mv3']), []);
});

test('the same file named twice is reported once, at its first place', () => {
  const found = checkManifestFiles('{\n  "icons": { "16": "icon.png" },\n  "action": { "default_icon": "icon.png" }\n}', 'manifest.json', [
    'manifest.json',
  ]);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.line, 2);
  assert.equal(found[0]?.column, 20);
  assert.match(found[0]?.detail ?? '', /^icons\.16 names icon\.png, which is not in the package/);
});

test('a manifest that is not JSON, or not an object, has nothing to check', () => {
  assert.deepEqual(checkManifestFiles('{', 'manifest.json', []), []);
  assert.deepEqual(checkManifestFiles('[1]', 'manifest.json', []), []);
});

test('scan: missing files are warnings on manifest.json; findings and the exit code are not touched', () => {
  const result = scanFiles(
    files({
      'manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'bg.js' }, icons: { 16: 'Icon.png' } }),
      'icon.png': 'png',
    })
  );
  assert.deepEqual(result.findings, []);
  assert.deepEqual(
    result.warnings.map((w) => [w.file, w.rule, w.match]),
    [
      ['manifest.json', 'case-mismatch', 'Icon.png'],
      ['manifest.json', 'missing-file', 'bg.js'],
    ]
  );
});

test('scan: --exclude does not make a present file missing, --allow leaves a reference out', () => {
  const manifest = JSON.stringify({ background: { service_worker: 'bg.js' }, icons: { 16: 'gone.png' } });
  const pkg = files({ 'manifest.json': manifest, 'bg.js': 'x=1' });
  assert.deepEqual(
    scanFiles(pkg, { exclude: ['bg.js'] }).warnings.map((w) => w.match),
    ['gone.png']
  );
  assert.deepEqual(scanFiles(pkg, { allow: ['gone.png'] }).warnings, []);
});

test('scan: a .zip is checked the same way, case included', () => {
  const zipPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mv3rc-files-')), 'ext.zip');
  fs.writeFileSync(zipPath, makeZip({ 'manifest.json': JSON.stringify({ content_scripts: [{ js: ['CS.js'] }] }), 'cs.js': 'x=1' }));
  assert.deepEqual(
    scanPath(zipPath).warnings.map((w) => [w.rule, w.match]),
    [['case-mismatch', 'CS.js']]
  );
});

test('cli: missing files are warnings in every format and keep exit 0, also with --fail-on-dynamic-code', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv3rc-files-cli-'));
  fs.writeFileSync(path.join(dir, 'manifest.json'), '{\n  "background": { "service_worker": "bg.js" }\n}\n');
  let out = '';
  const run = (...args: string[]) => {
    out = '';
    return main([dir, ...args], { out: (s) => (out += s), err: () => {} });
  };

  assert.equal(run(), 0);
  assert.match(out, /no remotely hosted code in 1 files/);
  assert.match(out, /1 warning\(s\): files the manifest names that are missing from the package/);
  assert.match(out, /manifest\.json:2:37 {2}bg\.js {2}\(file the manifest names is missing\)\n {6}background\.service_worker names bg\.js/);
  assert.doesNotMatch(out, /dynamic code/);
  assert.equal(run('--fail-on-dynamic-code'), 0);

  run('--format', 'github', '--fail-on-dynamic-code');
  assert.match(
    out,
    /^::warning file=[^,]*manifest\.json,line=2,col=37,title=Manifest%3A file the manifest names is missing::background\.service_worker names bg\.js/m
  );

  run('--format', 'sarif', '--fail-on-dynamic-code');
  const log = JSON.parse(out) as {
    runs: {
      tool: { driver: { rules: { id: string; defaultConfiguration: { level: string } }[] } };
      results: { ruleId: string; level: string }[];
    }[];
  };
  const rule = log.runs[0]?.tool.driver.rules.find((r) => r.id === 'missing-file');
  assert.equal(rule?.defaultConfiguration.level, 'warning');
  assert.deepEqual(
    log.runs[0]?.results.map((r) => [r.ruleId, r.level]),
    [['missing-file', 'warning']]
  );

  const summary = path.join(dir, 'summary.md');
  run('--summary', summary);
  assert.match(
    fs.readFileSync(summary, 'utf8'),
    /files the manifest names that are missing from the package[\s\S]*\| `manifest\.json:2:37` \| file the manifest names is missing/
  );
});
