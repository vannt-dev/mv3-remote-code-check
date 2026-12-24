import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { locateUserDataRisks, scanFiles, type PackageFile } from '../src/index.ts';
import { main } from '../src/cli.ts';

const found = (code: string, kind: 'script' | 'html' = 'script') => locateUserDataRisks(code, kind).map(({ rule, match }) => [rule, match]);

test('a request over plain HTTP or WS to another host', () => {
  assert.deepEqual(found('fetch("http://api.example.com/v1/save",{method:"POST",body:b})'), [
    ['insecure-request', 'http://api.example.com/v1/save'],
  ]);
  assert.deepEqual(found("window.fetch('http://api.example.com/x?'+q)"), [['insecure-request', 'http://api.example.com/x?']]);
  assert.deepEqual(found('navigator.sendBeacon(`http://t.example.com/b`,d)'), [['insecure-request', 'http://t.example.com/b']]);
  assert.deepEqual(found('const s=new WebSocket("ws://chat.example.com:8080/s")'), [['insecure-request', 'ws://chat.example.com:8080/s']]);
  assert.deepEqual(found('new EventSource("http://push.example.com/e")'), [['insecure-request', 'http://push.example.com/e']]);
  assert.deepEqual(found('x.open("POST","http://api.example.com/form",!0);x.send(d)'), [
    ['insecure-request', 'http://api.example.com/form'],
  ]);
  assert.deepEqual(found('e.open(t,"http://api.example.com/form")'), [['insecure-request', 'http://api.example.com/form']]);
  // some minifiers write every string as a template
  assert.deepEqual(found('e.open(`POST`,`http://api.example.com/form`)'), [['insecure-request', 'http://api.example.com/form']]);
  // a template literal ends where its first substitution starts
  assert.deepEqual(found('fetch(`http://api.example.com/u/${id}`)'), [['insecure-request', 'http://api.example.com/u/']]);
});

test('a form that posts to plain HTTP, in a page', () => {
  assert.deepEqual(found('<form method="post" action="http://forms.example.com/send"><input name=a></form>', 'html'), [
    ['insecure-request', 'http://forms.example.com/send'],
  ]);
  assert.deepEqual(found('<form action="https://forms.example.com/send"></form><form action="/local"></form>', 'html'), []);
});

test('no warning for HTTPS, loopback, a host built at run time, or addresses that send nothing', () => {
  for (const code of [
    'fetch("https://api.example.com/v1")',
    'new WebSocket("wss://chat.example.com/s")',
    'fetch("http://localhost:3000/x");fetch("http://127.0.0.1/x");fetch("http://[::1]:8/x")',
    'fetch("http://0.0.0.0:5/x");fetch("http://app.localhost/x")',
    'fetch("http://"+host+"/x");fetch(`http://${host}/x`)',
    'document.createElementNS("http://www.w3.org/2000/svg","svg")',
    'e.setAttributeNS("http://www.w3.org/1999/xlink","href",u)',
    'var l="http://opensource.org/licenses/MIT",n="http://schemas.openxmlformats.org/package/2006/relationships"',
    'window.open("http://example.com/help")',
    '// fetch("http://api.example.com/x")\n/* new WebSocket("ws://chat.example.com") */',
    'a.fetch("http://api.example.com/x")',
  ]) {
    assert.deepEqual(found(code), [], code);
  }
});

test('a token, a password or an email in a URL literal', () => {
  assert.deepEqual(found('fetch("https://api.example.com/v1/me?access_token=abc123def456")'), [
    ['data-in-url', 'https://api.example.com/v1/me?access_token=abc123def456'],
  ]);
  // the value put in when the code runs: the name is enough
  assert.deepEqual(found('u=`https://api.example.com/v1?user=1&api_key=${k}`'), [
    ['data-in-url', 'https://api.example.com/v1?user=1&api_key='],
  ]);
  assert.deepEqual(found('u="https://api.example.com/login?email="+encodeURIComponent(m)'), [
    ['data-in-url', 'https://api.example.com/login?email='],
  ]);
  assert.deepEqual(found('u="https://api.example.com/x?u=me%40example.com"'), [
    ['data-in-url', 'https://api.example.com/x?u=me%40example.com'],
  ]);
  assert.deepEqual(found("u='https://bob:hunter2@api.example.com/x'"), [['data-in-url', 'https://bob:hunter2@api.example.com/x']]);
  assert.deepEqual(found('<a href="https://example.com/?token=abc">x</a>', 'html'), [['data-in-url', 'https://example.com/?token=abc']]);
});

test('both rules on one address; the same address twice is reported once', () => {
  const code = 'fetch("http://api.example.com/x?token=abc");fetch("http://api.example.com/x?token=abc")';
  assert.deepEqual(found(code), [
    ['insecure-request', 'http://api.example.com/x?token=abc'],
    ['data-in-url', 'http://api.example.com/x?token=abc'],
  ]);
});

test('no data-in-url warning for package versions, font weights, keys that are not secrets, or comments', () => {
  for (const code of [
    'x="https://cdn.example.com/npm/@scope/pkg@1.2.3/dist/a.css"',
    'x="https://fonts.example.com/css2?family=Roboto:ital,wght@0,400;1,700&display=swap"',
    'x="https://example.com/gh/user/repo@main/file.min.css"',
    'x="https://example.com/search?q=a&page=2&sort=desc&tokenizer=std&monkey=1"',
    'x="https://example.com/a/b/c?keyword=x"',
    '/* see https://api.example.com/x?token=abc */',
    '// https://bob:pw@example.com/\n',
    'x="mailto:me@example.com"',
  ]) {
    assert.deepEqual(found(code), [], code);
  }
});

const file = (name: string, text: string): PackageFile => ({ name, read: () => Buffer.from(text) });

test('scanFiles: warnings only, with a detail that names the Store rule; --allow leaves them out', () => {
  const files = [
    file('manifest.json', JSON.stringify({ manifest_version: 3, name: 'x', version: '1' })),
    file('bg.js', 'fetch("http://api.example.com/x?token=abc")'),
    file('popup.html', '<form action="http://forms.example.com/send"></form>'),
  ];
  const { findings, warnings } = scanFiles(files);
  assert.deepEqual(findings, []);
  assert.deepEqual(
    warnings.map((w) => [w.file, w.rule, w.line, w.column]),
    [
      ['bg.js', 'insecure-request', 1, 8],
      ['bg.js', 'data-in-url', 1, 8],
      ['popup.html', 'insecure-request', 1, 15],
    ]
  );
  assert.ok(warnings.every((w) => w.detail?.includes('Purple Copper') && w.hint === undefined));
  assert.deepEqual(scanFiles(files, { allow: ['api.example.com', 'forms.example.com'] }).warnings, []);
});

function tempDir(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv3h-'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

function run(args: string[]) {
  let out = '';
  const code = main(args, { out: (s) => (out += s), err: (s) => (out += s) });
  return { code, out };
}

test('the CLI: exit code 0 in every format, a warning level in github and sarif, also with --fail-on-dynamic-code', () => {
  const dir = tempDir({
    'manifest.json': JSON.stringify({ manifest_version: 3, name: 'x', version: '1' }),
    'bg.js': 'fetch("http://api.example.com/x?email=a")',
  });
  for (const extra of [[], ['--fail-on-dynamic-code']]) {
    const text = run([dir, '--no-config', ...extra]);
    assert.equal(text.code, 0, text.out);
    assert.match(text.out, /2 warning\(s\): user data sent over plain HTTP or put in a URL/);
    assert.match(text.out, /bg\.js:1:8 {2}http:\/\/api\.example\.com\/x\?email=a {2}\(request over plain HTTP\)\n/);

    const github = run([dir, '--no-config', '--format', 'github', ...extra]);
    assert.equal(github.code, 0);
    assert.match(github.out, /^::warning .*title=User data%3A request over plain HTTP::/m);
    assert.match(github.out, /^::warning .*title=User data%3A data in a URL::/m);
    assert.doesNotMatch(github.out, /^::error/m);

    const sarif = run([dir, '--no-config', '--format', 'sarif', ...extra]);
    assert.equal(sarif.code, 0);
    const log = JSON.parse(sarif.out) as {
      runs: {
        tool: { driver: { rules: { id: string; defaultConfiguration: { level: string } }[] } };
        results: { ruleId: string; level: string }[];
      }[];
    };
    const [r] = log.runs;
    assert.deepEqual(
      r?.results.map((x) => [x.ruleId, x.level]),
      [
        ['insecure-request', 'warning'],
        ['data-in-url', 'warning'],
      ]
    );
    for (const id of ['insecure-request', 'data-in-url']) {
      assert.equal(r?.tool.driver.rules.find((x) => x.id === id)?.defaultConfiguration.level, 'warning');
    }
  }
  const summary = path.join(dir, 'mv3h-summary.md');
  assert.equal(run([dir, '--no-config', '--summary', summary]).code, 0);
  assert.match(fs.readFileSync(summary, 'utf8'), /\*\*2\*\* warning\(s\): user data sent over plain HTTP or put in a URL/);
});
