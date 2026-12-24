/**
 * The files a manifest names (service worker, content scripts, pages, icons, ...) have to be in the
 * package, under exactly that name: Chrome reads the package case-sensitively on Linux and
 * ChromeOS, so `Icon.png` for `icon.png` works on Windows and macOS only.
 */
import path from 'node:path';

/** The kind of a file warning. */
export type FileRule = 'missing-file' | 'case-mismatch' | 'backslash-path';

/** A file the manifest names that the package lacks, or has under another case. */
export interface FileFinding {
  /** The path as the manifest writes it. */
  match: string;
  rule: Exclude<FileRule, 'backslash-path'>;
  detail: string;
  /** Where the path stands in manifest.json, 1-based, when it can be found there. */
  line?: number;
  column?: number;
}

type Json = unknown;
const obj = (value: Json): Record<string, Json> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, Json>) : undefined;
const list = (value: Json): Json[] => (Array.isArray(value) ? value : []);

/** Each path the manifest names, with the key that names it, in the order of the manifest's sections. */
function references(manifest: Record<string, Json>): { key: string; value: Json }[] {
  const refs: { key: string; value: Json }[] = [];
  const add = (key: string, value: Json) => refs.push({ key, value });
  const addIcon = (key: string, value: Json) => {
    const map = obj(value);
    if (map) for (const [size, file] of Object.entries(map)) add(`${key}.${size}`, file);
    else add(key, value);
  };

  if (typeof manifest.default_locale === 'string') {
    add('default_locale', `_locales/${manifest.default_locale}/messages.json`);
  }
  addIcon('icons', manifest.icons);
  const background = obj(manifest.background);
  if (background) {
    add('background.service_worker', background.service_worker);
    list(background.scripts).forEach((file, i) => add(`background.scripts[${i}]`, file));
    add('background.page', background.page);
  }
  for (const name of ['action', 'browser_action', 'page_action', 'sidebar_action']) {
    const section = obj(manifest[name]);
    if (!section) continue;
    add(`${name}.default_popup`, section.default_popup);
    add(`${name}.default_panel`, section.default_panel);
    addIcon(`${name}.default_icon`, section.default_icon);
  }
  add('options_page', manifest.options_page);
  add('options_ui.page', obj(manifest.options_ui)?.page);
  add('devtools_page', manifest.devtools_page);
  add('side_panel.default_path', obj(manifest.side_panel)?.default_path);
  for (const [page, file] of Object.entries(obj(manifest.chrome_url_overrides) ?? {})) add(`chrome_url_overrides.${page}`, file);
  list(obj(manifest.sandbox)?.pages).forEach((file, i) => add(`sandbox.pages[${i}]`, file));
  list(manifest.content_scripts).forEach((script, i) => {
    for (const kind of ['js', 'css']) list(obj(script)?.[kind]).forEach((file, j) => add(`content_scripts[${i}].${kind}[${j}]`, file));
  });
  list(manifest.web_accessible_resources).forEach((entry, i) => {
    // Manifest V2: a list of paths; V3: a list of objects, each with its resources
    if (typeof entry === 'string') add(`web_accessible_resources[${i}]`, entry);
    else list(obj(entry)?.resources).forEach((file, j) => add(`web_accessible_resources[${i}].resources[${j}]`, file));
  });
  list(obj(manifest.declarative_net_request)?.rule_resources).forEach((rules, i) =>
    add(`declarative_net_request.rule_resources[${i}].path`, obj(rules)?.path)
  );
  add('storage.managed_schema', obj(manifest.storage)?.managed_schema);
  return refs;
}

/**
 * The package path a manifest value stands for, or undefined when it is not one to check: an
 * address, a message (`__MSG_x__`), a glob, a folder, or a path outside the package.
 */
function packagePath(value: string, base: string): string | undefined {
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(value) ||
    value.startsWith('//') ||
    value.includes('__MSG_') ||
    /[*?]/.test(value.split(/[?#]/)[0] ?? '')
  ) {
    return undefined;
  }
  const file = (value.split(/[?#]/)[0] ?? '').replace(/^\/+/, '');
  if (file === '' || file.endsWith('/')) return undefined;
  const resolved = path.posix.normalize(path.posix.join(base, file));
  if (resolved === '..' || resolved.startsWith('../') || resolved.split('/').includes('node_modules')) return undefined;
  return resolved;
}

/** Line and column (1-based) of the first string value `value` in the manifest's text. */
export function locate(text: string, value: string): { line: number; column: number } | undefined {
  const literal = JSON.stringify(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // a value, not a key: not followed by a colon
  const match = new RegExp(`${literal}(?!\\s*:)`).exec(text);
  if (!match) return undefined;
  const before = text.slice(0, match.index);
  const line = before.split('\n').length;
  return { line, column: match.index - before.lastIndexOf('\n') };
}

/**
 * Files the manifest at `manifestName` names that are not among `names` (every file of the
 * package), or that are there under another case. Paths are read from the manifest's folder.
 */
export function checkManifestFiles(text: string, manifestName: string, names: readonly string[]): FileFinding[] {
  let manifest: Record<string, Json> | undefined;
  try {
    manifest = obj(JSON.parse(text));
  } catch {
    return [];
  }
  if (!manifest) return [];
  const base = path.posix.dirname(manifestName) === '.' ? '' : path.posix.dirname(manifestName);
  // a ZIP entry `icons\a.png` (Compress-Archive) stands for icons/a.png; checkBackslashNames warns
  const slashed = names.map(forwardSlashes);
  const present = new Set(slashed);
  const byLowerCase = new Map(slashed.map((name) => [name.toLowerCase(), name]));
  const seen = new Set<string>();
  const found: FileFinding[] = [];
  for (const { key, value } of references(manifest)) {
    if (typeof value !== 'string') continue;
    const file = packagePath(value, base);
    if (file === undefined || present.has(file) || seen.has(file)) continue;
    seen.add(file);
    const other = byLowerCase.get(file.toLowerCase());
    found.push({
      match: value,
      ...(other
        ? {
            rule: 'case-mismatch' as const,
            detail: `${key} names ${value}, but the package has ${other.slice(base ? base.length + 1 : 0)}; names are case-sensitive on Linux and ChromeOS`,
          }
        : { rule: 'missing-file' as const, detail: `${key} names ${value}, which is not in the package` }),
      ...locate(text, value),
    });
  }
  return found;
}

/** `a\b` as `a/b`. */
export const forwardSlashes = (name: string) => name.replaceAll('\\', '/');

/** How many names with backslashes the warning lists before it stops. */
const LISTED = 3;

/**
 * One warning for the names of a package that split folders with backslashes (`icons\a.png`):
 * the ZIP format allows only `/`, and Compress-Archive in Windows PowerShell 5.1 writes `\`.
 * Undefined when no name has one.
 */
export function checkBackslashNames(names: readonly string[]): { match: string; rule: 'backslash-path'; detail: string } | undefined {
  const bad = names.filter((name) => name.includes('\\'));
  const [first] = bad;
  if (first === undefined) return undefined;
  const listed = bad.slice(0, LISTED).join(', ') + (bad.length > LISTED ? ', …' : '');
  return {
    match: first,
    rule: 'backslash-path',
    detail:
      `${bad.length} file ${bad.length === 1 ? 'name uses' : 'names use'} backslashes as folder separators (${listed}), ` +
      'which the ZIP format does not allow: Chrome may not find these files. Zip with forward slashes, ' +
      'e.g. Windows tar.exe -a -c -f or 7-Zip; Compress-Archive in Windows PowerShell 5.1 writes backslashes',
  };
}
