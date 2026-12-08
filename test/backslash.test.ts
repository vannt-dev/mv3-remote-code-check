import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkManifestFiles, scanPath } from '../src/index.ts';
import { main } from '../src/cli.ts';
import { makeZip } from './helpers.ts';

// what Compress-Archive in Windows PowerShell 5.1 writes: folders split with backslashes
const zipOf = (files: Record<string, string>) => {
  const zipPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mv3rc-backslash-')), 'ext.zip');
  fs.writeFileSync(zipPath, makeZip(files));
  return zipPath;
};

const manifest = JSON.stringify({
  manifest_version: 3,
  background: { service_worker: 'js/background.js' },
  icons: { 16: 'icons/icon-16x16.png', 32: 'icons/icon-32x32.png', 48: 'icons/Icon-48x48.png', 128: 'icons/gone.png' },
});
const pkg = {
  'manifest.json': manifest,
  'js\\background.js': 'self.x = 1;',
  'icons\\icon-16x16.png': 'png',
  'icons\\icon-32x32.png': 'png',
  'icons\\icon-48x48.png': 'png',
};

test('a zip with backslash names: one backslash-path warning, no missing file for what is there', () => {
  const result = scanPath(zipOf(pkg));
  assert.deepEqual(result.findings, []);
  assert.deepEqual(
    result.warnings.map((w) => [w.rule, w.match]),
    [
      ['backslash-path', 'js\\background.js'],
      ['case-mismatch', 'icons/Icon-48x48.png'],
      ['missing-file', 'icons/gone.png'],
    ]
  );
  const [warning] = result.warnings;
  assert.equal(warning?.file, 'js\\background.js');
  const detail = warning?.detail ?? '';
  assert.ok(detail.startsWith('4 file names use backslashes'), detail);
  assert.ok(detail.includes('js\\background.js, icons\\icon-16x16.png, icons\\icon-32x32.png, …'), detail);
  assert.ok(detail.includes('tar.exe -a -c -f'), detail);
  assert.ok(detail.includes('7-Zip'), detail);
  assert.ok(detail.includes('Compress-Archive in Windows PowerShell 5.1 writes backslashes'), detail);
});

test('checkManifestFiles reads a\\b as a/b', () => {
  const text = JSON.stringify({ background: { service_worker: 'js/bg.js' }, icons: { 16: 'img/a.png' } });
  assert.deepEqual(
    checkManifestFiles(text, 'manifest.json', ['manifest.json', 'js\\bg.js', 'img\\A.png']).map((f) => [f.rule, f.match]),
    [['case-mismatch', 'img/a.png']]
  );
});

test('the warning stands without a manifest, e.g. one under dist\\manifest.json', () => {
  const result = scanPath(zipOf({ 'dist\\manifest.json': manifest, 'dist\\js\\background.js': 'x=1' }));
  assert.deepEqual(
    result.warnings.map((w) => [w.rule, w.match]),
    [['backslash-path', 'dist\\manifest.json']]
  );
  assert.ok(result.warnings[0]?.detail?.startsWith('2 file names use backslashes'));
});

test('forward slashes only: no warning; folder entries ending in a backslash are not counted', () => {
  assert.deepEqual(scanPath(zipOf({ 'manifest.json': '{}', 'js/a.js': 'x=1' })).warnings, []);
  const result = scanPath(zipOf({ 'manifest.json': '{}', 'js\\': '', 'js\\a.js': 'x=1' }));
  assert.ok(result.warnings[0]?.detail?.startsWith('1 file name uses backslashes'), result.warnings[0]?.detail);
});

test('--allow and --exclude: names that are allowed or excluded are not counted', () => {
  const zipPath = zipOf(pkg);
  assert.ok(scanPath(zipPath, { allow: ['js\\'] }).warnings[0]?.detail?.startsWith('3 file names'));
  assert.ok(scanPath(zipPath, { exclude: ['icons/**'] }).warnings[0]?.detail?.startsWith('1 file name uses'));
  assert.deepEqual(
    scanPath(zipPath, { allow: ['\\'] }).warnings.map((w) => w.rule),
    ['case-mismatch', 'missing-file']
  );
});

test('cli: a warning in every format, exit 0 also with --fail-on-dynamic-code', () => {
  const zipPath = zipOf(pkg);
  let out = '';
  const run = (...args: string[]) => {
    out = '';
    return main([zipPath, ...args], { out: (s) => (out += s), err: () => {} });
  };

  assert.equal(run('--fail-on-dynamic-code'), 0);
  assert.match(out, /1 warning\(s\): file names with backslashes, which the ZIP format does not allow/);
  assert.ok(out.includes('js\\background.js  (file name with backslashes)\n      4 file names use backslashes'), out);
  assert.doesNotMatch(out, /dynamic code/);

  run('--format', 'github', '--fail-on-dynamic-code');
  assert.match(out, /^::warning title=Package%3A file name with backslashes::.*ext\.zip!\/js\\background\.js: 4 file names use/m);
  assert.doesNotMatch(out, /^::error/m);

  run('--format', 'sarif', '--fail-on-dynamic-code');
  const log = JSON.parse(out) as {
    runs: {
      tool: { driver: { rules: { id: string; defaultConfiguration: { level: string } }[] } };
      results: { ruleId: string; level: string; message: { text: string } }[];
    }[];
  };
  const rule = log.runs[0]?.tool.driver.rules.find((r) => r.id === 'backslash-path');
  assert.equal(rule?.defaultConfiguration.level, 'warning');
  const result = log.runs[0]?.results.find((r) => r.ruleId === 'backslash-path');
  assert.equal(result?.level, 'warning');
  assert.ok(result?.message.text.includes('tar.exe -a -c -f'));

  run('--format', 'json');
  const json = JSON.parse(out) as { warnings: { rule: string; detail: string }[] };
  assert.ok(json.warnings.find((w) => w.rule === 'backslash-path')?.detail.includes('7-Zip'));

  const summary = path.join(path.dirname(zipPath), 'summary.md');
  run('--summary', summary, '--fail-on-dynamic-code');
  const md = fs.readFileSync(summary, 'utf8');
  assert.match(md, /file names with backslashes, which the ZIP format does not allow/);
  assert.ok(md.includes('tar.exe -a -c -f'), md);
});
