import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { remoteCodeGuard, scanFiles, type DataReport, type PackageFile, type ScanResult } from '../src/index.ts';
import { main } from '../src/cli.ts';

const file = (name: string, text: string): PackageFile => ({ name, read: () => Buffer.from(text) });
const manifest = (fields: object = {}) =>
  file('manifest.json', JSON.stringify({ manifest_version: 3, name: 'x', version: '1', ...fields }));

function report(files: Record<string, string>, fields: object = {}, exclude: string[] = []): DataReport {
  const all = [manifest(fields), ...Object.entries(files).map(([name, text]) => file(name, text))];
  const { dataReport } = scanFiles(all, { dataReport: true, exclude });
  assert.ok(dataReport);
  return dataReport;
}

/** Each host with the calls that name it. */
const requests = (code: string) => report({ 'bg.js': code }).requests.map(({ host, places }) => [host, ...places.map((p) => p.call)]);
/** How many requests of a script have an address that is not written out. */
const unresolved = (code: string) => report({ 'bg.js': code }).unresolved.reduce((n, f) => n + f.places.length, 0);

test('the hosts written out in requests, with every call to each', () => {
  assert.deepEqual(requests('fetch("https://api.example.com/v1/x?a=1",{method:"POST"});fetch(`https://api.example.com/v2/${id}`)'), [
    ['https://api.example.com', 'fetch', 'fetch'],
  ]);
  assert.deepEqual(requests("navigator.sendBeacon('https://t.example.com:8443/b',d)"), [['https://t.example.com:8443', 'sendBeacon']]);
  assert.deepEqual(requests('new WebSocket("wss://ws.example.com/s");new EventSource("https://ev.example.com")'), [
    ['https://ev.example.com', 'EventSource'],
    ['wss://ws.example.com', 'WebSocket'],
  ]);
  assert.deepEqual(requests('x.open("POST","https://a.example.com/f",!0);y.open(`GET`,`http://B.example.com/f`)'), [
    ['http://b.example.com', 'XMLHttpRequest'],
    ['https://a.example.com', 'XMLHttpRequest'],
  ]);
  assert.deepEqual(requests('fetch(new Request("https://a.example.com/x"));fetch(new URL("https://b.example.com/x"))'), [
    ['https://a.example.com', 'fetch'],
    ['https://b.example.com', 'fetch'],
  ]);
  // what stands before the host is a key, not a host
  assert.deepEqual(requests('fetch("https://key:pw@in.example.com/x")'), [['https://in.example.com', 'fetch']]);
  assert.deepEqual(requests('fetch("https://api.example.com"+path);fetch(`https://api.example.com${p}`)'), [
    ['https://api.example.com', 'fetch', 'fetch'],
  ]);
  // a host put together at run time is named as far as it is written
  assert.deepEqual(requests('fetch(`https://eu-${n}.example.com/x`);fetch("https://api."+region+".example.com")'), [
    ['https://api.…', 'fetch'],
    ['https://eu-…', 'fetch'],
  ]);
});

test('where each call stands', () => {
  const { requests: found } = report({ 'bg.js': 'x();\n fetch("https://api.example.com/x")' });
  assert.deepEqual(found, [{ host: 'https://api.example.com', places: [{ file: 'bg.js', line: 2, column: 2, call: 'fetch' }] }]);
});

test('requests whose address is not written out are counted, with the hosts named in the same file', () => {
  for (const code of [
    'fetch(url)',
    'fetch(u,{method:"POST"})',
    'fetch("".concat(base,"/x"))',
    'fetch("https://"+host+"/x")',
    'fetch(`https://${host}/x`)',
    'fetch(new Request(u))',
    'navigator.sendBeacon(u,d)',
    'new WebSocket(u)',
    'x.open("POST",u,!0)',
    'var r=new XMLHttpRequest;r.open(m,u,!0)',
    'if(await fetch(u)){x()}',
  ]) {
    assert.equal(unresolved(code), 1, code);
    assert.deepEqual(requests(code), [], code);
  }
  const { unresolved: found } = report({
    'bg.js':
      'const API="https://api.example.com/v1",X="http://www.w3.org/2000/svg",Y="https://a";\n' +
      '// see https://docs.example.com\nfetch(API+"/me");fetch(API)',
    'clean.js': 'x="https://other.example.com"',
  });
  assert.equal(found.length, 1);
  assert.deepEqual([found[0]?.file, found[0]?.places.length, found[0]?.hosts], ['bg.js', 2, ['api.example.com']]);
});

test('no request: files of the package, definitions, other functions named alike, strings and comments', () => {
  for (const code of [
    'fetch("/data.json");fetch("data/a.json");fetch("data:text/plain,a");fetch("")',
    'fetch(chrome.runtime.getURL("a.json"));fetch(browser.runtime.getURL(p))',
    'class A{fetch(a,b){return 1}};var o={fetch({kind:e}){}};function fetch(){}',
    'repo.fetch(u);this.fetch(u);window.open(u,"_blank");indexedDB.open(n,1)',
    'x="fetch(url)";// fetch(url)\n/* new WebSocket(u) */',
  ]) {
    assert.equal(unresolved(code), 0, code);
    assert.deepEqual(requests(code), [], code);
  }
});

test('what pages and styles load from other hosts, and forms', () => {
  const found = report({
    'p.html':
      '<link rel="stylesheet" href="https://fonts.example.com/css2?family=A">\n<link rel=preconnect href=https://static.example.com>' +
      '<link rel="canonical" href="https://home.example.com"><a href="https://link.example.com">x</a>' +
      '<img alt="a" src="//img.example.com/a.png"><!-- <img src="https://old.example.com/a.png"> --><img src="local.png">' +
      '<form method=post action="https://forms.example.com/send"></form><style>body{background:url(https://bg.example.com/a.png)}</style>',
    'a.css': '@import "https://imp.example.com/a.css";/* url(https://no.example.com) */a{src:url("https://font.example.com/a.woff2")}',
  });
  assert.deepEqual(
    found.loads.map(({ host, places }) => [host, places[0]?.file]),
    [
      ['//img.example.com', 'p.html'],
      ['https://bg.example.com', 'p.html'],
      ['https://font.example.com', 'a.css'],
      ['https://fonts.example.com', 'p.html'],
      ['https://imp.example.com', 'a.css'],
      ['https://static.example.com', 'p.html'],
    ]
  );
  assert.deepEqual(
    found.requests.map(({ host, places }) => [host, places[0]?.call]),
    [['https://forms.example.com', 'form']]
  );
});

test('known analytics SDKs, by where they send and by npm package', () => {
  const found = report({
    'a.js': 'init({dsn:"https://abc123@o12345.ingest.us.sentry.io/678"});x={api_host:"https://api-js.mixpanel.com"}',
    'b.js':
      '// node_modules/posthog-js/dist/module.js\nvar a;\n// node_modules/.pnpm/x@1/node_modules/@amplitude/analytics-core/lib/a.js\n',
    'c.js.map': '{"version":3,"sources":["../node_modules/@sentry/core/esm/a.js"],"mappings":""}',
    'd.js': 'x="sentry, mixpanel and amplitude";// node_modules/react/index.js\n',
  });
  assert.deepEqual(found.sdks, [
    { name: 'Amplitude', files: ['b.js'], signs: ['npm package @amplitude/analytics-core'] },
    { name: 'Mixpanel', files: ['a.js'], signs: ['api-js.mixpanel.com'] },
    { name: 'PostHog', files: ['b.js'], signs: ['npm package posthog-js'] },
    { name: 'Sentry', files: ['a.js', 'c.js.map'], signs: ['o12345.ingest.us.sentry.io', 'npm package @sentry/core'] },
  ]);
});

test('a package nested in the folder of another scope is named, not the folder', () => {
  const found = report({ 'a.js.map': '{"sources":["node_modules/@bugsnag/node_modules/@bugsnag/core/a.js"]}' });
  assert.deepEqual(found.sdks, [{ name: 'Bugsnag', files: ['a.js.map'], signs: ['npm package @bugsnag/core'] }]);
});

test('the hosts the manifest asks for, in every key that can name one', () => {
  const fields = {
    permissions: ['storage', 'https://old.example.com/*', '<all_urls>', 7],
    host_permissions: ['https://*.example.com/*', null],
    optional_host_permissions: ['*://*/*'],
    content_scripts: [{ matches: ['https://site.example.com/*'] }, 'x'],
  };
  assert.deepEqual(report({}, fields).hosts, [
    { key: 'permissions', patterns: ['https://old.example.com/*', '<all_urls>'] },
    { key: 'host_permissions', patterns: ['https://*.example.com/*'] },
    { key: 'optional_host_permissions', patterns: ['*://*/*'] },
    { key: 'content_scripts', patterns: ['https://site.example.com/*'] },
  ]);
  assert.deepEqual(report({}, { host_permissions: 'x', content_scripts: { a: 1 } }).hosts, []);
});

test('--exclude leaves a file out of the report, and --allow does not', () => {
  assert.deepEqual(report({ 'vendor/a.js': 'fetch("https://a.example.com")' }, {}, ['vendor/**']).requests, []);
  const { dataReport } = scanFiles([file('a.js', 'fetch("https://a.example.com")')], { dataReport: true, allow: ['a.example.com'] });
  assert.equal(dataReport?.requests.length, 1);
});

test('the report is made only when asked for', () => {
  const result = scanFiles([manifest(), file('bg.js', 'fetch("https://a.example.com")')]);
  assert.deepEqual(Object.keys(result), ['files', 'findings', 'warnings']);
});

test('hostile input is read in bounded time', () => {
  const n = 100_000;
  const started = performance.now();
  report({
    'a.js': 'fetch('.repeat(n),
    'b.js': 'fetch("'.repeat(n),
    'c.js': "x.open('a',".repeat(n),
    'd.js': `fetch(${' '.repeat(n * 5)}`,
    'e.js': 'fetch(new URL('.repeat(n),
    'f.js': '"https://'.repeat(n),
    'g.js': `fetch("https://${'a.'.repeat(n)}`,
    'h.js': 'node_modules/'.repeat(n),
    'i.js': 'new XMLHttpRequest;'.repeat(n),
    'j.html': '<img '.repeat(n),
    'k.html': '<!--'.repeat(n),
    'l.html': `<link ${'rel='.repeat(n)}>`,
    'm.css': 'url('.repeat(n) + '/*'.repeat(n),
    'n.js': 'ingest.'.repeat(n) + 'a.'.repeat(n),
  });
  assert.ok(performance.now() - started < 20_000, `took ${performance.now() - started} ms`);
});

function tempDir(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv3d-'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

function run(args: string[]) {
  let out = '';
  let err = '';
  const code = main([...args, '--no-config'], { out: (s) => (out += s), err: (s) => (err += s) });
  return { code, out, err };
}

const EXTENSION = {
  'manifest.json': JSON.stringify({ manifest_version: 3, name: 'x', version: '1', host_permissions: ['https://*.example.com/*'] }),
  'bg.js': 'fetch("https://api.example.com/x");fetch(u);x={dsn:"https://k@o1.ingest.sentry.io/2"}',
  'p.html': '<link rel="stylesheet" href="https://fonts.example.com/a.css">',
};

test('the CLI: --data-report adds the report to text and github, and never changes the exit code', () => {
  const dir = tempDir(EXTENSION);
  const plain = run([dir]);
  const text = run([dir, '--data-report']);
  assert.equal(text.code, 0);
  assert.ok(text.out.startsWith(plain.out), 'the usual report comes first, unchanged');
  const added = text.out.slice(plain.out.length);
  assert.match(added, /where this package can send data/);
  assert.match(added, /https:\/\/api\.example\.com {2}fetch {2}bg\.js:1:1\n/);
  assert.match(added, /not written out[^\n]*: 1\n {4}bg\.js:1:\d+ {2}fetch\n {6}hosts named in the file: o1\.ingest\.sentry\.io\n/);
  assert.match(added, /https:\/\/fonts\.example\.com {2}link {2}p\.html:1:\d+\n/);
  assert.match(added, /Sentry {2}o1\.ingest\.sentry\.io {2}bg\.js\n/);
  assert.match(added, /host_permissions {2}https:\/\/\*\.example\.com\/\*\n/);

  const github = run([dir, '--data-report', '--format', 'github']);
  assert.equal(github.code, 0);
  assert.match(github.out, /where this package can send data/);
  assert.doesNotMatch(github.out, /^::(?:error|warning)/m);

  // remote code still fails
  const bad = tempDir({ 'a.js': 'x="https://unpkg.com/a"' });
  assert.equal(run([bad, '--data-report']).code, 1);

  // a package that sends nothing says so
  const quiet = run([tempDir({ 'a.js': 'x=1' }), '--data-report']);
  assert.match(quiet.out, /requests to a host written in the scripts: none/i);
});

test('the CLI: --data-report in json, in the Markdown summary and with sarif', () => {
  const dir = tempDir(EXTENSION);
  const json = JSON.parse(run([dir, '--data-report', '--format', 'json']).out) as ScanResult;
  assert.equal(json.dataReport?.requests[0]?.host, 'https://api.example.com');
  assert.equal((JSON.parse(run([dir, '--format', 'json']).out) as ScanResult).dataReport, undefined);

  const summary = path.join(tempDir({}), 'summary.md');
  assert.equal(run([dir, '--data-report', '--format', 'sarif', '--summary', summary]).code, 0);
  const markdown = fs.readFileSync(summary, 'utf8');
  assert.match(markdown, /### Where this package can send data/);
  assert.match(markdown, /`https:\/\/api\.example\.com`/);
  assert.match(markdown, /Sentry/);

  // SARIF has no place for it
  const sarif = run([dir, '--data-report', '--format', 'sarif']);
  assert.equal(sarif.code, 2);
  assert.match(sarif.err, /--data-report/);
  assert.equal(sarif.out, '');
});

test('text from the manifest cannot write workflow commands or break the table', () => {
  const dir = tempDir({
    'manifest.json': JSON.stringify({ host_permissions: ['https://a/*\n::error::x', '`|<b>', '\u001b[31mred'] }),
  });
  const summary = path.join(dir, 'summary.md');
  const { out } = run([dir, '--data-report', '--format', 'github', '--summary', summary]);
  assert.doesNotMatch(out, /^::error/m);
  assert.ok(!out.includes('\u001b'));
  assert.doesNotMatch(fs.readFileSync(summary, 'utf8'), /``\||\n::error/);
});

test('the Vite plugin makes no report', () => {
  const dir = tempDir(EXTENSION);
  assert.doesNotThrow(() => remoteCodeGuard().writeBundle.handler({ dir }));
});
