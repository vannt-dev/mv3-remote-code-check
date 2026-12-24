import fs from 'node:fs';
import path from 'node:path';
import { locateRemoteCode, type Located, type Rule } from './patterns.ts';
import { checkManifest } from './manifest.ts';
import { locateDynamicCode } from './dynamic.ts';
import { detectObfuscation, type ObfuscationRule } from './obfuscation.ts';
import { locateUserDataRisks, type UserDataRule } from './user-data.ts';
import { DataReportBuilder, type DataReport } from './data-report.ts';
import { PermissionUses, type PermissionRule } from './permissions.ts';
import { zipEntries, type PackageFile } from './zip.ts';
import { OriginFinder, type NpmPackage } from './origin.ts';
import { hintFor, type SdkHint } from './known-sdks.ts';
import { checkBackslashNames, checkManifestFiles, forwardSlashes, type FileRule } from './files.ts';

/** Files the review reads as code or as markup that can load code. */
export const SCANNED = /\.(?:m?js|cjs|html?|css|json|svg|xhtml)$/i;

/** Pages, read for forms that post over plain HTTP. */
const PAGES = /\.(?:html?|xhtml)$/i;

/** Files that can use an extension API, or an address a permission unlocks. */
const API_USERS = /\.(?:m?js|cjs|html?|xhtml|css)$/i;

/** Sources a build compiles: with them in it, a folder is not a built package. */
const SOURCES = /(?<!\.d)\.(?:[cm]?tsx?|jsx|vue|svelte)$/i;

/** Files also read for dynamic code (eval and the like). */
export const SCRIPTS = /\.(?:m?js|cjs)$/i;

const OBFUSCATION_POLICY = 'The Chrome Web Store rejects obfuscated code; minified code is fine';

/** One reference to remotely hosted code in a package, or one warning. */
export interface Finding {
  /** '/'-separated path inside the package. */
  file: string;
  line?: number;
  column?: number;
  match: string;
  rule: Rule | FileRule | ObfuscationRule | UserDataRule | PermissionRule;
  detail?: string;
  /** The npm package the finding came from, when a source map or a bundler comment says so. */
  package?: NpmPackage;
  /** The documented fix, when the finding is an address of a known SDK (Firebase Auth, Amplitude, ...). */
  hint?: SdkHint;
}

export interface ScanOptions {
  /** Leave out findings that contain one of these texts. */
  allow?: readonly string[];
  /** Leave out files matching one of these globs (`*` one segment, `**` any number). */
  exclude?: readonly string[];
  /** Also list where the package can send data. `allow` does not apply to that list. */
  dataReport?: boolean;
}

export interface ScanResult {
  /** How many files were read. */
  files: number;
  /** Remotely hosted code: what the Chrome Web Store rejects. */
  findings: Finding[];
  /**
   * Dynamic code (rule `dynamic-code`), blocked by the MV3 content security policy at run time, and
   * files the manifest names that the package lacks (`missing-file`) or has in another case
   * (`case-mismatch`), one `backslash-path` warning when file names split folders with `\`, and
   * scripts that look obfuscated rather than minified (`obfuscated-code`), user data sent over
   * plain HTTP (`insecure-request`) or put in an address (`data-in-url`), and permissions no script
   * seems to use (`unused-permission`).
   */
  warnings: Finding[];
  /** Where the package can send data, with the option `dataReport`. */
  dataReport?: DataReport;
}

/** Scans an unpacked extension folder or a packed .zip / .crx. */
export function scanPath(target: string, options: ScanOptions = {}): ScanResult {
  const stat = fs.statSync(target);
  if (stat.isDirectory()) return scanFiles(dirFiles(target), options);
  return scanFiles(archiveFiles(fs.readFileSync(target)), options);
}

/** The same over files already in memory. */
export function scanFiles(files: readonly PackageFile[], { allow = [], exclude = [], dataReport = false }: ScanOptions = {}): ScanResult {
  const excluded = exclude.map(globToRegExp);
  // globs are written with '/', which a name with backslashes (a\b) matches as a/b
  const isExcluded = (name: string) => excluded.some((re) => re.test(forwardSlashes(name)));
  const allowed = (match: string) => allow.some((text) => match.includes(text));
  const manifestName = shallowestManifest(files.map((f) => f.name));
  const findings: Finding[] = [];
  const warnings: Finding[] = [];
  const origins = new OriginFinder(files);
  const manifest = files.find((f) => f.name === manifestName);
  const uses = manifest && !isExcluded(manifest.name) ? new PermissionUses(manifest.read().toString('utf8')) : undefined;
  const data = dataReport ? new DataReportBuilder() : undefined;
  let count = 0;
  for (const file of files) {
    if (data && /\.map$/i.test(file.name) && !isExcluded(file.name)) data.readPackages(file.name, file.read().toString('utf8'));
    if (!SCANNED.test(file.name)) continue;
    if (isExcluded(file.name)) {
      if (uses?.looking) readExcluded(file, uses);
      continue;
    }
    count++;
    const text = file.read().toString('utf8');
    let originOf: ReturnType<OriginFinder['forFile']> | undefined;
    const packageAt: ReturnType<OriginFinder['forFile']> = (...at) => (originOf ??= origins.forFile(file, text))(...at);
    const take = (
      into: Finding[],
      { match, rule, index, line, column }: Omit<Located, 'rule'> & { rule: Rule | UserDataRule },
      detail?: string
    ) => {
      if (allowed(match)) return;
      const pkg = packageAt(index, line, column);
      // a known SDK's fix is about its remote code, not about dynamic code or user data
      const hint = rule === 'dynamic-code' || detail ? undefined : hintFor(match, pkg);
      into.push({
        file: file.name,
        line,
        column,
        match,
        rule,
        ...(detail ? { detail } : {}),
        ...(pkg ? { package: pkg } : {}),
        ...(hint ? { hint } : {}),
      });
    };
    for (const located of locateRemoteCode(text)) take(findings, located);
    if (API_USERS.test(file.name)) uses?.read(text);
    if (SCRIPTS.test(file.name)) data?.readScript(file.name, text, packageAt);
    else if (PAGES.test(file.name)) data?.readPage(file.name, text);
    else if (/\.css$/i.test(file.name)) data?.readStyle(file.name, text);
    if (SCRIPTS.test(file.name)) {
      for (const located of locateDynamicCode(text)) take(warnings, located);
      const sign = detectObfuscation(text);
      if (sign && uses) uses.hidden = true;
      if (sign && !allowed(sign.match)) {
        const { match, line, column, reasons } = sign;
        warnings.push({
          file: file.name,
          line,
          column,
          match,
          rule: 'obfuscated-code',
          detail: `looks obfuscated, not minified: ${reasons.join('; ')}. ${OBFUSCATION_POLICY}`,
        });
      }
    }
    if (SCRIPTS.test(file.name) || PAGES.test(file.name)) {
      for (const risk of locateUserDataRisks(text, SCRIPTS.test(file.name) ? 'script' : 'html')) take(warnings, risk, risk.detail);
    }
    if (file.name === manifestName) {
      for (const finding of checkManifest(text)) {
        if (!allowed(finding.match)) findings.push({ file: file.name, ...finding });
      }
    }
  }
  const backslashes = checkBackslashNames(files.map((f) => f.name).filter((name) => !isExcluded(name) && !allowed(name)));
  if (backslashes) warnings.push({ file: backslashes.match, ...backslashes });
  // every file counts as present, an excluded one too; only the manifest's own exclusion skips this
  if (manifest && uses) {
    const names = files.map((f) => f.name);
    const named = checkManifestFiles(manifest.read().toString('utf8'), manifest.name, names);
    // a script or page that is not there could hold the use, and so could a source that is not read
    const unreadable = named.some((f) => f.rule === 'missing-file' && API_USERS.test(f.match)) || names.some((name) => SOURCES.test(name));
    for (const { line, column, ...finding } of [...named, ...(unreadable ? [] : uses.unused())]) {
      if (!allowed(finding.match)) warnings.push({ file: manifest.name, ...(line ? { line, column } : {}), ...finding });
    }
  }
  if (!data) return { files: count, findings, warnings };
  return { files: count, findings, warnings, dataReport: data.finish(manifest?.read().toString('utf8')) };
}

/** An excluded script is not checked, but the permissions it uses are used. */
function readExcluded(file: PackageFile, uses: PermissionUses): void {
  if (!API_USERS.test(file.name)) return;
  try {
    const text = file.read().toString('utf8');
    uses.read(text);
    if (SCRIPTS.test(file.name) && detectObfuscation(text)) uses.hidden = true;
  } catch {
    uses.hidden = true;
  }
}

/**
 * The files of a built folder that still name remotely hosted code, each with what was found.
 * Kept in the shape browser-extension's build used.
 */
export function findRemoteCodeInDir(dir: string, options?: ScanOptions): { file: string; found: string[] }[] {
  const byFile = new Map<string, string[]>();
  for (const { file, match } of scanPath(dir, options).findings) {
    const found = byFile.get(file) ?? [];
    found.push(match);
    byFile.set(file, found);
  }
  return [...byFile].map(([file, found]) => ({ file, found }));
}

function dirFiles(dir: string): PackageFile[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const full = path.join(entry.parentPath, entry.name);
      return { name: path.relative(dir, full).split(path.sep).join('/'), read: () => fs.readFileSync(full), path: full };
    })
    .filter(({ name }) => !name.split('/').includes('node_modules'));
}

// A .crx is a ZIP behind a header; the ZIP's offsets count from the start of the ZIP part.
function archiveFiles(buffer: Buffer): PackageFile[] {
  if (buffer.toString('latin1', 0, 4) === 'Cr24') {
    const version = buffer.readUInt32LE(4);
    const start = version === 2 ? 16 + buffer.readUInt32LE(8) + buffer.readUInt32LE(12) : 12 + buffer.readUInt32LE(8);
    return zipEntries(buffer.subarray(start));
  }
  return zipEntries(buffer);
}

function shallowestManifest(names: string[]): string | undefined {
  return names
    .filter((name) => name === 'manifest.json' || name.endsWith('/manifest.json'))
    .sort((a, b) => a.split('/').length - b.split('/').length)[0];
}

/** '*' is one path segment, '**' any number; a pattern without '/' matches a file name anywhere. */
export function globToRegExp(glob: string): RegExp {
  const body = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '')
    .replace(/\*\*/g, '')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(//g, '(?:.*/)?')
    .replace(//g, '.*');
  return new RegExp(glob.includes('/') ? `^${body}$` : `(?:^|/)${body}$`);
}
