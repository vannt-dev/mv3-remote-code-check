/**
 * Where a package can send data, to help fill in the Privacy tab of the Chrome Web Store. A list to
 * read, not a check: nothing in it is right or wrong.
 *
 * A request names its host only when the address is written in the call. Most code keeps addresses
 * in variables, so the other requests are listed too, with the hosts named in the same file: an
 * empty list of hosts must not read as "sends nothing".
 */
import { ANALYTICS_SDKS } from './analytics.ts';
import { closingParen, maskStringsAndComments } from './dynamic.ts';
import type { NpmPackage } from './origin.ts';
import { lineStartsOf, position } from './patterns.ts';
import { REQUEST_CALLS, literalAt } from './user-data.ts';

/** One request or one loaded file. */
export interface DataPlace {
  file: string;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  /** `fetch`, `sendBeacon`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `form`, or what loads the file: a tag or `css`. */
  call: string;
  /** The npm package the call is in, when a source map or a bundler comment says so. */
  package?: NpmPackage;
}

/** A host, as `https://api.example.com`, with what sends to it. A name that goes on at run time ends in `…`. */
export interface DataHost {
  host: string;
  places: DataPlace[];
}

export interface DataReport {
  /** Hosts written out in requests and forms. */
  requests: DataHost[];
  /** Requests whose address is not written out, by file, with the https and wss hosts the file names. */
  unresolved: { file: string; places: DataPlace[]; hosts: string[] }[];
  /** Hosts that pages and style sheets load images, fonts, styles or frames from. */
  loads: DataHost[];
  /** Analytics and error-reporting SDKs found, with what gave each away. */
  sdks: { name: string; files: string[]; signs: string[] }[];
  /** The host patterns of the manifest, by key. */
  hosts: { key: string; patterns: string[] }[];
}

type OriginOf = (index: number, line: number, column: number) => NpmPackage | undefined;

const CALLS = new RegExp(REQUEST_CALLS.map(([, source]) => `(${source})`).join('|'), 'g');
const HTTP_METHOD = /^\.open\s*\(\s*["'`](?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)["'`]/i;
/** `new Request(` and `new URL(` hand their first argument on. */
const WRAPPERS = /^(?:new\s+(?:Request|URL)\s*\(\s*){1,2}/;
/** The address of a file of the package. */
const OWN_FILE = /^[\w$.?]*getURL\s*\(/;

const ADDRESS = /^(?:(https?|wss?):)?\/\/(?:[^/?#@\s]{0,200}@)?(\[[0-9a-f:.]+\]|[\w.-]{1,253})?(:\d+)?/i;
/** An encrypted address between quotes. XML namespaces, which send nothing, are http. */
const SECURE_LITERAL = /["'`](?:https|wss):\/\/(?:[^/?#@\s"'`]{0,200}@)?([\w-]{1,63}(?:\.[\w-]{1,63}){0,20}\.[a-z]{2,24})(?![\w.-])/gi;
const PLACEHOLDER_HOST = /^(?:(?:www\.)?example\.(?:com|org|net)|foo\.bar)$/i;
const NODE_MODULE = /node_modules[\\/]((?:@[\w.-]{1,100}[\\/])?(?!node_modules[\\/])[\w.-]{1,100})[\\/]/g;

const TAGS = /<(form|link|img|iframe|frame|audio|video|source|track|embed|object|script)\b([^>]{0,2000})/gi;
const TAG_ADDRESS: Record<string, RegExp> = {
  form: attribute('action'),
  link: attribute('href'),
  object: attribute('data'),
};
const SRC = attribute('src');
/** The kinds of link that load something, or open a connection to the host. */
const LOADING_REL = /\srel\s*=\s*["']?[^"'>]{0,100}(?:stylesheet|preload|preconnect|prefetch|icon|manifest)/i;
const CSS_ADDRESS = /(?:url\(\s*|@import\s+)["']?((?:https?:)?\/\/[^"')\s]+)/gi;

function attribute(name: string): RegExp {
  return new RegExp(`\\s${name}\\s*=\\s*["']?((?:https?:)?//[^"'\\s>]+)`, 'i');
}

/** Reads the files of a package one by one and lists where they can send data. */
export class DataReportBuilder {
  private readonly requests = new Map<string, DataPlace[]>();
  private readonly loads = new Map<string, DataPlace[]>();
  private readonly unresolved: DataReport['unresolved'] = [];
  private readonly sdks = new Map<string, { files: Set<string>; signs: Set<string> }>();

  readScript(file: string, code: string, originOf: OriginOf): void {
    const masked = maskStringsAndComments(code);
    const lineStarts = lineStartsOf(code);
    const place = (index: number, call: string): DataPlace => {
      const { line, column } = position(lineStarts, index);
      const pkg = originOf(index, line, column);
      return { file, line, column, call, ...(pkg ? { package: pkg } : {}) };
    };
    const named = new Set<string>();
    const open: DataPlace[] = [];
    let xhr = false;
    for (const m of code.matchAll(CALLS)) {
      // in a string or a comment
      if (masked[m.index] !== code[m.index]) continue;
      const call = REQUEST_CALLS[m.slice(1).findIndex((group) => group !== undefined)]?.[0] ?? '';
      const host = hostOf(code, masked, m.index, m.index + m[0].length, call);
      if (host === 'none') continue;
      if (call === 'XMLHttpRequest') xhr = true;
      if (host) {
        named.add(host.replace(/^\w*:?\/\//, ''));
        add(this.requests, host, place(m.index, call));
      } else open.push(place(m.index, call));
    }
    // `.open(method, url)` alone could open anything; where the file makes such requests, say so once each
    if (!xhr) for (const m of masked.matchAll(/(?<![\w$.])new\s+XMLHttpRequest(?![\w$])/g)) open.push(place(m.index, 'XMLHttpRequest'));
    if (open.length) this.unresolved.push({ file, places: open, hosts: secureHosts(code, masked, named) });

    for (const { name, hosts } of ANALYTICS_SDKS) for (const m of code.matchAll(hosts)) this.addSdk(name, file, m[0]);
    this.readPackages(file, code);
  }

  /** The npm packages a source map, or the comments of a bundle, name. */
  readPackages(file: string, text: string): void {
    const names = new Set<string>();
    for (const m of text.matchAll(NODE_MODULE)) names.add((m[1] as string).replace('\\', '/'));
    for (const name of names) {
      const sdk = ANALYTICS_SDKS.find(({ packages }) => packages.test(name));
      if (sdk) this.addSdk(sdk.name, file, `npm package ${name}`);
    }
  }

  readPage(file: string, text: string): void {
    const html = blankBetween(text, '<!--', '-->');
    const lineStarts = lineStartsOf(html);
    for (const m of html.matchAll(TAGS)) {
      const tag = (m[1] as string).toLowerCase();
      const attributes = m[2] as string;
      if (tag === 'link' && !LOADING_REL.test(attributes)) continue;
      const host = originIn((TAG_ADDRESS[tag] ?? SRC).exec(attributes)?.[1]);
      if (host) add(tag === 'form' ? this.requests : this.loads, host, { file, ...position(lineStarts, m.index), call: tag });
    }
    this.readStyle(file, html);
  }

  readStyle(file: string, text: string): void {
    const css = blankBetween(text, '/*', '*/');
    const lineStarts = lineStartsOf(css);
    for (const m of css.matchAll(CSS_ADDRESS)) {
      const host = originIn(m[1]);
      if (host) add(this.loads, host, { file, ...position(lineStarts, m.index), call: 'css' });
    }
  }

  finish(manifestText: string | undefined): DataReport {
    return {
      requests: sorted(this.requests),
      unresolved: this.unresolved,
      loads: sorted(this.loads),
      sdks: [...this.sdks]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([name, { files, signs }]) => ({ name, files: [...files], signs: [...signs] })),
      hosts: manifestHosts(manifestText),
    };
  }

  private addSdk(name: string, file: string, sign: string): void {
    const sdk = this.sdks.get(name) ?? { files: new Set<string>(), signs: new Set<string>() };
    sdk.files.add(file);
    sdk.signs.add(sign);
    this.sdks.set(name, sdk);
  }
}

function add(hosts: Map<string, DataPlace[]>, host: string, place: DataPlace): void {
  const places = hosts.get(host);
  if (places) places.push(place);
  else hosts.set(host, [place]);
}

const sorted = (hosts: Map<string, DataPlace[]>): DataHost[] =>
  [...hosts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([host, places]) => ({ host, places }));

/**
 * The host a call at `start` sends to, given that its address argument starts at `at`: undefined
 * when it is put together at run time, 'none' when the call sends nothing to another host (a file
 * of the package, a definition, a call of something else).
 */
function hostOf(code: string, masked: string, start: number, at: number, call: string): string | undefined {
  const argument = at + (WRAPPERS.exec(masked.slice(at, at + 100))?.[0].length ?? 0);
  const first = code[argument];
  if (first === '"' || first === "'" || first === '`') {
    const literal = literalAt(code, argument);
    const end = argument + 1 + literal.length;
    const goesOn = code[end] === '$' || /^\s*(?:\+|\.concat\()/.test(code.slice(end + 1, end + 40));
    const m = ADDRESS.exec(literal.replaceAll('\\/', '/'));
    if (!m) return literal === '' && goesOn ? undefined : 'none';
    const scheme = m[1] ? `${m[1].toLowerCase()}://` : '//';
    const name = m[2]?.toLowerCase();
    if (!name) return undefined;
    const rest = literal.replaceAll('\\/', '/')[m[0].length];
    const whole = rest === undefined ? !goesOn || /^localhost$|^\[|\.[\w-]*\w$/.test(name) : /[/?#:]/.test(rest);
    return whole ? `${scheme}${name}${m[3] ?? ''}` : `${scheme}${name}…`;
  }
  if (call === 'XMLHttpRequest') return HTTP_METHOD.test(code.slice(start, start + 100)) ? undefined : 'none';
  if (first === undefined || first === ')' || OWN_FILE.test(code.slice(argument, argument + 100))) return 'none';
  // `fetch(a, b) {` defines a method or function named fetch
  const close = closingParen(masked, masked.indexOf('(', start));
  return close !== -1 && /^\s*\{/.test(masked.slice(close + 1, close + 100)) ? 'none' : undefined;
}

/** The https and wss hosts a script names in its strings, but for those in `named`. */
function secureHosts(code: string, masked: string, named: ReadonlySet<string>): string[] {
  const hosts = new Set<string>();
  for (const m of code.matchAll(SECURE_LITERAL)) {
    const host = (m[1] as string).toLowerCase();
    if (masked[m.index] === code[m.index] && !named.has(host) && !PLACEHOLDER_HOST.test(host)) hosts.add(host);
  }
  return [...hosts].sort();
}

/** `https://host:port` of an address, or undefined when it has no host. */
function originIn(address: string | undefined): string | undefined {
  const m = address === undefined ? null : ADDRESS.exec(address);
  return m?.[2] ? `${m[1] ? `${m[1]}:` : ''}//${m[2]}${m[3] ?? ''}`.toLowerCase() : undefined;
}

/** The text with everything from each `open` to the next `close` turned into spaces. */
function blankBetween(text: string, open: string, close: string): string {
  let out = '';
  let from = 0;
  for (let at = text.indexOf(open); at !== -1; at = text.indexOf(open, from)) {
    const end = text.indexOf(close, at + open.length);
    const to = end === -1 ? text.length : end + close.length;
    out += text.slice(from, at) + text.slice(at, to).replace(/[^\n]/g, ' ');
    from = to;
  }
  return out + text.slice(from);
}

function manifestHosts(text: string | undefined): DataReport['hosts'] {
  let manifest: Record<string, unknown>;
  try {
    manifest = (JSON.parse(text ?? 'null') ?? {}) as Record<string, unknown>;
  } catch {
    return [];
  }
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
  // Manifest V2 keeps host patterns among the permissions
  const patterns = (value: unknown) => strings(value).filter((item) => item === '<all_urls>' || item.includes('://'));
  const scripts = Array.isArray(manifest.content_scripts) ? (manifest.content_scripts as ({ matches?: unknown } | null)[]) : [];
  return [
    { key: 'permissions', patterns: patterns(manifest.permissions) },
    { key: 'optional_permissions', patterns: patterns(manifest.optional_permissions) },
    { key: 'host_permissions', patterns: strings(manifest.host_permissions) },
    { key: 'optional_host_permissions', patterns: strings(manifest.optional_host_permissions) },
    { key: 'content_scripts', patterns: [...new Set(scripts.flatMap((script) => strings(script?.matches)))] },
  ].filter((entry) => entry.patterns.length > 0);
}
