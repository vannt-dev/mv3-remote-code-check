import type { DataHost, DataPlace, DataReport } from './data-report.ts';
import type { Finding, ScanResult } from './scan.ts';

const RULE_TEXT: Record<Finding['rule'], string> = {
  'cdn-address': 'address on a script CDN',
  'remote-script-file': 'script file on another host',
  'script-tag': 'script tag naming another host',
  'script-tag-built': 'script tag whose address is built at run time',
  'manifest-csp': 'content security policy allows outside scripts',
  'dynamic-code': 'dynamic code evaluation',
  'missing-file': 'file the manifest names is missing',
  'case-mismatch': 'file the manifest names differs in case',
  'backslash-path': 'file name with backslashes',
  'obfuscated-code': 'obfuscated code',
  'insecure-request': 'request over plain HTTP',
  'data-in-url': 'data in a URL',
  'unused-permission': 'permission that looks unused',
};

/** How a dynamic-code warning is reported: a warning, or an error with --fail-on-dynamic-code. */
export type DynamicLevel = 'warning' | 'error';

const DYNAMIC_TEXT = 'dynamic code, which the MV3 content security policy blocks in extension pages';
const DYNAMIC_TITLE = 'Dynamic code: eval, new Function or a string timer, blocked by the MV3 CSP';

/**
 * Warnings that stay warnings whatever --fail-on-dynamic-code says, in groups: the heading of each
 * group, the prefix of its annotation titles and the full description of its SARIF rules.
 */
const GROUPS: { rules: Finding['rule'][]; text: string; prefix: string; description: string }[] = [
  {
    rules: ['missing-file', 'case-mismatch'],
    text: 'files the manifest names that are missing from the package, or differ in case',
    prefix: 'Manifest',
    description:
      'The manifest names a file that the package does not hold under that exact name. Chrome reads ' +
      'names case-sensitively on Linux and ChromeOS; a missing file stops the extension or the page from loading.',
  },
  {
    rules: ['backslash-path'],
    text: 'file names with backslashes, which the ZIP format does not allow',
    prefix: 'Package',
    description:
      'File names in the package split folders with backslashes (icons\\a.png), which the ZIP format does not ' +
      'allow; Chrome may not find these files. Compress-Archive in Windows PowerShell 5.1 writes such names.',
  },
  {
    rules: ['obfuscated-code'],
    text: 'scripts that look obfuscated, which the Chrome Web Store rejects (minified code is fine)',
    prefix: 'Obfuscation',
    description:
      'The script carries signs of an obfuscator such as javascript-obfuscator (_0x names, a rotated string ' +
      'array, escaped letters, debugger traps, self-defending code). The Chrome Web Store rejects obfuscated ' +
      'code; minified code is allowed.',
  },
  {
    rules: ['insecure-request', 'data-in-url'],
    text: 'user data sent over plain HTTP or put in a URL, which the Chrome Web Store rejects (Purple Copper)',
    prefix: 'User data',
    description:
      'A request (fetch, sendBeacon, XMLHttpRequest, WebSocket, EventSource or a form) goes to another host over ' +
      'http:// or ws://, or an address carries a token, a password or an email address. The Chrome Web Store asks ' +
      'for user data to be sent encrypted, and not in query parameters even over HTTPS ("Purple Copper").',
  },
  {
    rules: ['unused-permission'],
    text: 'permissions with no use found in the scripts (a guess), which the Chrome Web Store rejects (Purple Potassium)',
    prefix: 'Permissions',
    description:
      'The manifest asks for a permission, and no script of the package names the API it unlocks. The Chrome Web ' +
      'Store rejects permissions an extension does not use ("Purple Potassium"). This is a guess from the text of ' +
      'the scripts: check it before you remove the permission.',
  },
];
const groupOf = (rule: Finding['rule']) => GROUPS.find((g) => g.rules.includes(rule));
/** A warning of one of the GROUPS, whose detail says more than its match. */
const isPlainWarning = (f: Finding) => groupOf(f.rule) !== undefined;
/** The warnings split into dynamic code, then one list per group. */
const split = (warnings: Finding[]) =>
  [warnings.filter((f) => !isPlainWarning(f)), ...GROUPS.map((g) => warnings.filter((f) => g.rules.includes(f.rule)))] as const;

const where = (f: Finding) => `${f.file}${f.line ? `:${f.line}:${f.column}` : ''}`;
const shorten = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The npm package a finding came from, in a few words; a guess says so. Empty without one. */
function origin(f: Finding, long = true): string {
  const pkg = f.package;
  if (!pkg) return '';
  const id = pkg.version ? `${pkg.name}@${pkg.version}` : pkg.name;
  if (pkg.via === 'source-map') return `from npm package ${id}${long ? ' via source map' : ''}`;
  return `probably from npm package ${id}${long ? ' (guessed from a bundler comment)' : ''}`;
}

/** A known SDK's fix for a finding, in one line. Empty without one. */
const fix = (f: Finding) => (f.hint ? `${f.hint.sdk}: ${f.hint.text} See ${f.hint.url}` : '');

export function formatText(target: string, { files, findings, warnings }: ScanResult, level: DynamicLevel = 'warning'): string {
  const list = (items: Finding[]) =>
    items
      .map(
        (f) =>
          `  ${where(f)}  ${shorten(f.match)}  (${RULE_TEXT[f.rule]})\n` +
          `${f.package ? `      ${origin(f)}\n` : ''}${f.hint ? `      fix: ${fix(f)}\n` : ''}` +
          `${isPlainWarning(f) && f.detail ? `      ${f.detail}\n` : ''}`
      )
      .join('');
  let text = findings.length
    ? `${target}: ${findings.length} reference(s) to remotely hosted code, which Manifest V3 forbids\n${list(findings)}`
    : `${target}: no remotely hosted code in ${files} files\n`;
  const [dynamic, ...groups] = split(warnings);
  if (dynamic.length) text += `${target}: ${dynamic.length} ${level}(s): ${DYNAMIC_TEXT}\n${list(dynamic)}`;
  groups.forEach((items, i) => {
    if (items.length) text += `${target}: ${items.length} warning(s): ${GROUPS[i]?.text}\n${list(items)}`;
  });
  return text;
}

/** One path: one JSON object. Several: one array of them, so the output stays a single JSON value. */
export function formatJson(scans: { target: string; result: ScanResult }[]): string {
  const reports = scans.map(({ target, result }) => ({ target, ...result }));
  return `${JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 2)}\n`;
}

/**
 * GitHub workflow commands. `fileRoot` is the scanned folder's path from the repository root, so
 * an annotation lands on the file; for an archive there is no such file (null) and the target is
 * named in the message instead.
 */
export function formatGithub(target: string, result: ScanResult, fileRoot: string | null, level: DynamicLevel = 'warning'): string {
  const annotate = (command: DynamicLevel, title?: string) => (f: Finding) => {
    const props: string[] = [];
    if (fileRoot !== null) {
      props.push(`file=${escapeProperty(joinPath(fileRoot, f.file))}`);
      if (f.line) props.push(`line=${f.line}`, `col=${f.column}`);
    }
    props.push(`title=${escapeProperty(title ?? `Remote code: ${RULE_TEXT[f.rule]}`)}`);
    const place = fileRoot === null ? `${target}!/${where(f)}: ` : '';
    const from = f.package ? ` (${origin(f, false)})` : '';
    const hint = f.hint ? `. Fix: ${fix(f)}` : '';
    const what = isPlainWarning(f) && f.detail ? f.detail : shorten(f.match, 300);
    return `::${command} ${props.join(',')}::${escapeData(`${place}${what}${from}${hint}`)}`;
  };
  const [dynamic, ...groups] = split(result.warnings);
  const out = [
    ...result.findings.map(annotate('error')),
    ...dynamic.map(annotate(level, DYNAMIC_TITLE)),
    ...groups.flat().map((f) => annotate('warning', `${groupOf(f.rule)?.prefix}: ${RULE_TEXT[f.rule]}`)(f)),
  ];
  out.push(formatText(target, result, level).trimEnd());
  return `${out.join('\n')}\n`;
}

/**
 * One SARIF 2.1.0 log for every path, for GitHub code scanning (github/codeql-action/upload-sarif).
 * `root` is the path from the repository root; a folder's findings point at its files, an archive's
 * at the archive itself, with the file inside it named in the message.
 */
export function formatSarif(
  scans: { target: string; result: ScanResult; root: string; isDir: boolean }[],
  version: string,
  level: DynamicLevel = 'warning'
): string {
  const rules = Object.entries(RULE_TEXT).map(([id, text]) => {
    const group = groupOf(id as Finding['rule']);
    return group
      ? {
          id,
          name: id,
          shortDescription: { text: `${group.prefix}: ${text}` },
          fullDescription: { text: group.description },
          defaultConfiguration: { level: 'warning' },
        }
      : id === 'dynamic-code'
        ? {
            id,
            name: id,
            shortDescription: { text: `Dynamic code: ${text}` },
            fullDescription: {
              text:
                'The Manifest V3 content security policy of extension pages blocks eval, new Function and a ' +
                'string given to setTimeout or setInterval; such code throws when it runs.',
            },
            defaultConfiguration: { level: 'warning' },
          }
        : {
            id,
            name: id,
            shortDescription: { text: `Remote code: ${text}` },
            fullDescription: { text: `Manifest V3 forbids remotely hosted code; the Chrome Web Store rejects a package with a ${text}.` },
            defaultConfiguration: { level: 'error' },
          };
  });
  const results = scans.flatMap(({ target, result, root, isDir }) =>
    [...result.findings, ...result.warnings].map((f) => {
      const uri = isDir ? joinPath(root, f.file) : joinPath(root, '').replace(/\/$/, '');
      const place = isDir ? '' : `${where(f)} in ${target}: `;
      return {
        ruleId: f.rule,
        level: isPlainWarning(f) ? 'warning' : f.rule === 'dynamic-code' ? level : 'error',
        message: {
          text: `${place}${isPlainWarning(f) && f.detail ? f.detail : shorten(f.match, 300)} (${RULE_TEXT[f.rule]}${f.package ? `; ${origin(f)}` : ''})${f.hint ? `. Fix: ${fix(f)}` : ''}`,
        },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri },
              ...(isDir && f.line ? { region: { startLine: f.line, startColumn: f.column } } : {}),
            },
          },
        ],
        ...(f.package || f.hint
          ? {
              properties: {
                ...(f.package
                  ? {
                      npmPackage: f.package.name,
                      ...(f.package.version ? { npmPackageVersion: f.package.version } : {}),
                      npmPackageVia: f.package.via,
                      npmPackageSource: f.package.source,
                    }
                  : {}),
                ...(f.hint ? { fixSdk: f.hint.sdk, fixHint: f.hint.text, fixUrl: f.hint.url } : {}),
              },
            }
          : {}),
      };
    })
  );
  const log = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'mv3-remote-code-check',
            version,
            informationUri: 'https://github.com/vannt-dev/mv3-remote-code-check',
            rules,
          },
        },
        results,
      },
    ],
  };
  return `${JSON.stringify(log, null, 2)}\n`;
}

export function formatMarkdown(target: string, { files, findings, warnings }: ScanResult, level: DynamicLevel = 'warning'): string {
  const table = (items: Finding[]) =>
    '| Where | What | Found |\n| --- | --- | --- |\n' +
    items
      .map(
        (f) =>
          `| \`${where(f)}\` | ${RULE_TEXT[f.rule]}${f.package ? `, ${origin(f, false)}` : ''}` +
          `${isPlainWarning(f) && f.detail ? `<br>${f.detail.replaceAll('|', '\\|')}` : ''}` +
          `${f.hint ? `<br>**Fix (${f.hint.sdk}):** ${f.hint.text.replaceAll('|', '\\|')} [Docs](${f.hint.url})` : ''} ` +
          `| \`${shorten(f.match, 120).replaceAll('|', '\\|')}\` |\n`
      )
      .join('');
  let text = findings.length
    ? `### Remote code check\n\n\`${target}\`: **${findings.length}** reference(s) to remotely hosted code, ` +
      `which Manifest V3 forbids.\n\n${table(findings)}`
    : `### Remote code check\n\n\`${target}\`: no remotely hosted code in ${files} files.\n`;
  const [dynamic, ...groups] = split(warnings);
  if (dynamic.length) text += `\n\`${target}\`: **${dynamic.length}** ${level}(s): ${DYNAMIC_TEXT}.\n\n${table(dynamic)}`;
  groups.forEach((items, i) => {
    if (items.length) text += `\n\`${target}\`: **${items.length}** warning(s): ${GROUPS[i]?.text}.\n\n${table(items)}`;
  });
  return text;
}

// Names from the package itself: a line break or an escape code in one must not reach the log.
const clean = (text: string) => text.replace(/[\p{Cc}\u2028\u2029]/gu, ' ');
/** The first few of a list, and how many more there are. */
const some = (items: readonly string[], max: number) =>
  items.slice(0, max).map(clean).join(', ') + (items.length > max ? ` (+${items.length - max} more)` : '');
/** How many places of a host or a file are listed; --format json has them all. */
const PLACES = 3;
const callsOf = (places: readonly DataPlace[]) => [...new Set(places.map((p) => p.call))].join(', ');
/** The first places; a file is named once: `a.js:1:20, 1:300, b.js:2:4`. */
const placesOf = (places: readonly DataPlace[]) =>
  some(
    places.map(({ file, line, column, package: pkg }, i) => {
      const before = i % PLACES ? places[i - 1]?.file : undefined;
      return `${file === before ? '' : `${file}:`}${line}:${column}${pkg ? ` (npm package ${pkg.name})` : ''}`;
    }),
    PLACES
  );

const DATA_TITLE = 'Where this package can send data';
const DATA_NOTE =
  'A guide for the Privacy tab of the Chrome Web Store, read from the text of the package. What a bundled library ' +
  'collects counts as collected by the extension. Requests made in a way this tool does not know are not listed.';

interface DataSection {
  title: string;
  /** How many there are, when a row stands for several. */
  count?: number;
  rows: { cells: string[]; note?: string }[];
}

/** The parts of the data report, each with its heading and rows. */
function dataSections({ requests, unresolved, loads, sdks, hosts }: DataReport): DataSection[] {
  const byHost = (list: DataHost[]) => list.map(({ host, places }) => ({ cells: [host, callsOf(places), placesOf(places)] }));
  return [
    { title: 'Requests to a host written in the scripts', rows: byHost(requests) },
    {
      title: 'Requests whose address is not written out, to check by hand',
      count: unresolved.reduce((n, { places }) => n + places.length, 0),
      rows: unresolved.map(({ places, hosts: named }) => ({
        cells: [placesOf(places), callsOf(places)],
        ...(named.length ? { note: `hosts named in the file: ${some(named, 10)}` } : {}),
      })),
    },
    { title: 'Loaded by pages and style sheets', rows: byHost(loads) },
    {
      title: 'Signs of analytics and error-reporting SDKs',
      rows: sdks.map(({ name, signs, files }) => ({ cells: [name, some(signs, 5), some(files, 3)] })),
    },
    { title: 'Hosts the manifest asks for', rows: hosts.map(({ key, patterns }) => ({ cells: [key, some(patterns, 20)] })) },
  ];
}

export function formatDataText(target: string, report: DataReport): string {
  let text = `\n${target}: ${DATA_TITLE.toLowerCase()}\n`;
  for (const { title, count, rows } of dataSections(report)) {
    text += `  ${title}: ${rows.length ? (count ?? rows.length) : 'none'}\n`;
    for (const { cells, note } of rows) text += `    ${cells.join('  ')}\n${note ? `      ${note}\n` : ''}`;
  }
  return `${text}  ${DATA_NOTE.replaceAll('. ', '.\n  ')}\n`;
}

export function formatDataMarkdown(target: string, report: DataReport): string {
  // a code span in a table: no backtick, and no bar without a backslash
  const code = (text: string) => `\`${text.replaceAll('`', "'").replaceAll('|', '\\|')}\``;
  let text = `### ${DATA_TITLE}\n\n\`${target}\`. ${DATA_NOTE}\n`;
  for (const { title, count, rows } of dataSections(report)) {
    text += `\n**${title}:** ${rows.length ? (count ?? rows.length) : 'none'}\n`;
    if (!rows.length) continue;
    const width = rows[0]?.cells.length ?? 0;
    text += `\n|${' |'.repeat(width)}\n|${' --- |'.repeat(width)}\n`;
    for (const { cells, note } of rows) text += `| ${cells.map(code).join(' | ')}${note ? `<br>${code(note)}` : ''} |\n`;
  }
  return text;
}

export function joinPath(root: string, file: string): string {
  const clean = root
    .replace(/\\/g, '/')
    // A leading ./ or a lone . only: a leading .. is part of the path.
    .replace(/^\.(\/|$)/, '')
    .replace(/\/$/, '');
  return clean ? `${clean}/${file}` : file;
}

const escapeData = (s: string) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (s: string) => escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
