import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectObfuscation, scanFiles, type PackageFile } from '../src/index.ts';
import { main } from '../src/cli.ts';

// One popup script (source.js), written for these tests, and what tools make of it:
// - minified-terser.js: terser 5 `-c -m --module`
// - minified-esbuild.js: esbuild 0.28 `--minify --charset=ascii`
// javascript-obfuscator 4.2.2 (run from a scratch folder, not a dependency):
// - obfuscated-default.js: no options
// - obfuscated-escaped-strings.js: `--identifier-names-generator mangled --string-array false
//   --unicode-escape-sequence true`
// - obfuscated-self-defending.js: `--identifier-names-generator mangled --string-array false
//   --self-defending true --debug-protection true`
// - obfuscated-no-string-array.js: `--identifier-names-generator mangled --string-array false`
// Dean Edwards' /packer/ output shape (word dictionary + decoder), each decodes back to source.js:
// - packed-base62.js: `eval(function(p,a,c,k,e,r){…` with base62 words
// - packed-base36.js: `eval(function(p,a,c,k,e,d){…`, the variant with `d` and base36 words
// - eval-not-packed.js: plain eval and new Function, which are dynamic code but not packed
const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'obfuscation');
const read = (name: string) => fs.readFileSync(path.join(fixtures, name), 'utf8');
const reasons = (name: string) => detectObfuscation(read(name))?.reasons ?? [];

test('plain and minified code is not obfuscated', () => {
  for (const name of ['source.js', 'minified-terser.js', 'minified-esbuild.js']) {
    assert.equal(detectObfuscation(read(name)), undefined, name);
  }
});

test('javascript-obfuscator defaults: _0x names and the rotated string array', () => {
  const found = reasons('obfuscated-default.js');
  assert.ok(
    found.some((r) => /^\d+ names like _0x[0-9a-f]+$/.test(r)),
    found.join(' | ')
  );
  assert.ok(found.includes('an array of strings rotated at load time'), found.join(' | '));
});

test('escaped strings, self-defending code and debug protection are each enough', () => {
  assert.ok(
    reasons('obfuscated-escaped-strings.js').some((r) => /^\d+ letters and digits escaped in strings, such as \\x73$/.test(r)),
    reasons('obfuscated-escaped-strings.js').join(' | ')
  );
  const found = reasons('obfuscated-self-defending.js');
  assert.ok(found.includes('a debugger trap built at run time'), found.join(' | '));
  assert.ok(found.includes('self-defending code that checks its own source'), found.join(' | '));
});

test('without a string array or _0x names: hex numbers and escaped spaces together', () => {
  const found = reasons('obfuscated-no-string-array.js');
  assert.deepEqual(
    found.map((r) => r.replace(/\d+/g, 'N')),
    ['N of N numbers written in hex', 'N plain characters escaped in strings, such as \\xN']
  );
});

test('Dean Edwards packer: eval(function(p,a,c,k,e,r) and the e,d variant are each enough', () => {
  for (const name of ['packed-base62.js', 'packed-base36.js']) {
    const found = detectObfuscation(read(name));
    assert.ok(found?.reasons.includes('packed by a packer that rebuilds the code at run time'), name);
    assert.match(found?.match ?? '', /^eval\(function\(p,a,c,k,e,[rd]\)$/, name);
    assert.equal(found?.line, 1, name);
    assert.equal(found?.column, 1, name);
  }
});

test('plain eval(function(…)) and new Function are not packed code', () => {
  assert.equal(detectObfuscation(read('eval-not-packed.js')), undefined);
  // the scan still reports them as dynamic code, as before, and adds no obfuscation warning
  const result = scanFiles(
    Object.entries({
      'manifest.json': JSON.stringify({ manifest_version: 3, background: { service_worker: 'bg.js' } }),
      'bg.js': read('eval-not-packed.js'),
    }).map(([name, text]) => ({ name, read: () => text }))
  );
  assert.deepEqual(result.findings, []);
  assert.deepEqual(
    result.warnings.map((w) => w.rule),
    ['dynamic-code', 'dynamic-code', 'dynamic-code']
  );
});

test('one weak sign alone is not enough: data tables in hex, regular expressions with \\x20', () => {
  const table = `var t=[${Array.from({ length: 300 }, (_, i) => `0x${i.toString(16)}`).join(',')}];`;
  assert.equal(detectObfuscation(table), undefined);
  const regexps = Array.from({ length: 40 }, (_, i) => `var r${i}=/[\\x20\\t\\r\\n]+/g;`).join('');
  assert.equal(detectObfuscation(regexps), undefined);
  // escaped letters spread thin over a large bundle
  const bundle = `var s="\\x41\\x42";${'x=1;'.repeat(5000)}`.repeat(30);
  assert.equal((bundle.match(/\\x4/g) ?? []).length, 60);
  assert.equal(detectObfuscation(bundle), undefined);
  // a few _0x names, as in a bundle that holds a small obfuscated helper, are not enough either
  assert.equal(detectObfuscation('var _0x1a2b3c=1,_0x2b3c4d=2,_0x3c4d5e=3;'), undefined);
});

test('the sign is placed: line and column of the first strong sign', () => {
  const found = detectObfuscation(`// header\n${read('obfuscated-default.js')}`);
  assert.equal(found?.line, 2);
  assert.ok(found?.match.startsWith('_0x') || found?.match.startsWith('while'), found?.match);
});

const pkg = (): PackageFile[] =>
  Object.entries({
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      background: { service_worker: 'bg.js' },
      action: { default_popup: 'popup.html' },
    }),
    'popup.html': '<script src="popup.js"></script>',
    'popup.js': read('obfuscated-default.js'),
    'bg.js': read('minified-terser.js'),
    'vendor/lib.min.js': read('minified-esbuild.js'),
  }).map(([name, text]) => ({ name, read: () => text }));

test('scan: one obfuscated-code warning per obfuscated script; findings untouched', () => {
  const result = scanFiles(pkg());
  assert.deepEqual(result.findings, []);
  assert.deepEqual(
    result.warnings.map((w) => [w.file, w.rule]),
    [['popup.js', 'obfuscated-code']]
  );
  const [warning] = result.warnings;
  assert.equal(warning?.line, 1);
  assert.match(warning?.detail ?? '', /^looks obfuscated, not minified: \d+ names like _0x/);
  assert.match(warning?.detail ?? '', /The Chrome Web Store rejects obfuscated code; minified code is fine/);
});

test('scan: --exclude skips the file, --allow leaves out the sign', () => {
  assert.deepEqual(scanFiles(pkg(), { exclude: ['popup.js'] }).warnings, []);
  const match = scanFiles(pkg()).warnings[0]?.match ?? '';
  assert.deepEqual(scanFiles(pkg(), { allow: [match] }).warnings, []);
});

test('cli: a warning in every format, exit 0 also with --fail-on-dynamic-code', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv3rc-obfuscation-'));
  for (const file of pkg()) {
    fs.mkdirSync(path.dirname(path.join(dir, file.name)), { recursive: true });
    fs.writeFileSync(path.join(dir, file.name), file.read());
  }
  let out = '';
  const run = (...args: string[]) => {
    out = '';
    return main([dir, ...args], { out: (s) => (out += s), err: () => {} });
  };

  assert.equal(run('--fail-on-dynamic-code'), 0);
  assert.match(out, /1 warning\(s\): scripts that look obfuscated, which the Chrome Web Store rejects/);
  assert.match(out, /popup\.js:1:\d+ {2}\S+ {2}\(obfuscated code\)\n {6}looks obfuscated, not minified/);

  run('--format', 'github', '--fail-on-dynamic-code');
  assert.match(out, /^::warning file=[^,]*popup\.js,line=1,col=\d+,title=Obfuscation%3A obfuscated code::looks obfuscated/m);
  assert.doesNotMatch(out, /^::error/m);

  run('--format', 'sarif', '--fail-on-dynamic-code');
  const log = JSON.parse(out) as {
    runs: {
      tool: { driver: { rules: { id: string; defaultConfiguration: { level: string } }[] } };
      results: { ruleId: string; level: string }[];
    }[];
  };
  assert.equal(log.runs[0]?.tool.driver.rules.find((r) => r.id === 'obfuscated-code')?.defaultConfiguration.level, 'warning');
  assert.deepEqual(
    log.runs[0]?.results.map((r) => [r.ruleId, r.level]),
    [['obfuscated-code', 'warning']]
  );

  const summary = path.join(dir, 'summary.md');
  run('--summary', summary);
  assert.match(
    fs.readFileSync(summary, 'utf8'),
    /scripts that look obfuscated[\s\S]*`popup\.js:1:\d+` \| obfuscated code<br>looks obfuscated/
  );
});
