/**
 * The Chrome Web Store asks extensions to send user data securely ("Purple Copper"): never over
 * plain HTTP, and not in URL query parameters, even over HTTPS, since servers log them. Neither
 * is remotely hosted code, so both are warnings.
 *
 * A built bundle is full of `http://` addresses that send nothing (XML namespaces, licence links),
 * so the first check looks only at addresses given to a call that sends a request. Addresses held
 * in a variable, or put together at run time, are not seen.
 */
import { maskStringsAndComments } from './dynamic.ts';
import { lineStartsOf, position } from './patterns.ts';

/** The rules of user-data warnings. */
export type UserDataRule = 'insecure-request' | 'data-in-url';

/** One address that sends data insecurely or carries data. */
export interface UserDataRisk {
  /** The address, as far as the source text spells it out. */
  match: string;
  rule: UserDataRule;
  /** Offset of the address in the text. */
  index: number;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  /** What was found, and the Store's rule. */
  detail: string;
}

const POLICY_HTTP = 'The Chrome Web Store rejects user data sent without encryption (Purple Copper)';
const POLICY_URL = 'The Chrome Web Store asks not to put user data in URL query parameters, even over HTTPS (Purple Copper)';

const GLOBAL = '(?:(?:window|self|globalThis)\\s*\\.\\s*)?';
/** The calls that send a request, each as a regular expression that ends where its address starts. */
export const REQUEST_CALLS: readonly (readonly [call: string, source: string])[] = [
  ['fetch', `(?<![\\w$.])${GLOBAL}fetch\\s*\\(\\s*`],
  ['sendBeacon', `(?<![\\w$])sendBeacon\\s*\\(\\s*`],
  ['WebSocket', `(?<![\\w$.])new\\s+WebSocket\\s*\\(\\s*`],
  ['EventSource', `(?<![\\w$.])new\\s+EventSource\\s*\\(\\s*`],
  // xhr.open(method, url)
  ['XMLHttpRequest', `\\.open\\s*\\(\\s*(?:"[^"\\n]*"|'[^'\\n]*'|\`[^\`\\n]*\`|[\\w$.]+)\\s*,\\s*`],
];
// Each of them given an address in quotes. The last group is the quote that opens the address.
const REQUEST = new RegExp(`(?:${REQUEST_CALLS.map(([, source]) => source).join('|')})(["'\`])`, 'g');

/** A form in a page that posts to a plain HTTP address. */
const FORM = /<form\b[^>]*?\saction\s*=\s*(["']?)(http:\/\/[^"'\s>]+)/gi;

/** The scheme and host of an unencrypted address. */
const UNENCRYPTED = /^(http|ws):\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)/i;
const LOOPBACK = /^(?:localhost|[a-z0-9.-]+\.localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)$/i;

/** An address between quotes; it ends where a template literal's first substitution starts. */
const URL_LITERAL = /(["'`])((?:https?|wss?):\/\/[^\s"'`<>\\$]+)/gi;

/** A user name and password before the host. */
const USERINFO = /^[a-z]+:\/\/[^/?#@:\s]+:[^/?#@\s]+@/i;

/** Query or fragment parameters that hold a secret or a person's address, named as such. */
const SECRET_PARAM =
  /[?&#;]((?:access|auth|id|refresh|bearer)[_-]?token|token|api[_-]?key|apikey|client[_-]?secret|secret|password|passwd|pwd|e-?mail|session[_-]?id|jwt)=/i;

/** An email address as a query value, `@` written out or as %40. */
const EMAIL = /(?:^|[=&?#;,:/])[\w.+-]+(?:@|%40)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?![\w.-])/i;

/** A JSON Web Token as a query value. */
const JWT = /eyJ[\w-]{8,}\.eyJ[\w-]{8,}\./;

/** What an address carries that should not be in one, in a few words, or undefined. */
function dataInUrl(url: string): string | undefined {
  if (USERINFO.test(url)) return 'a user name and password';
  const start = url.search(/[?#]/);
  if (start === -1) return undefined;
  const query = url.slice(start);
  const param = SECRET_PARAM.exec(query);
  if (param) return `a parameter named "${param[1]}"`;
  if (EMAIL.test(query.slice(1))) return 'an email address';
  if (JWT.test(query)) return 'a JSON Web Token';
  return undefined;
}

/** The text of the string literal that opens at `at`, up to its end or its first substitution. */
export function literalAt(code: string, at: number): string {
  const quote = code[at];
  let j = at + 1;
  while (j < code.length && code[j] !== quote && code[j] !== '\n') {
    if (code[j] === '\\') j += 2;
    else if (quote === '`' && code[j] === '$' && code[j + 1] === '{') break;
    else j++;
  }
  return code.slice(at + 1, Math.min(j, code.length));
}

/**
 * Addresses in a script (`kind` 'script') or a page ('html') that send data over plain HTTP or WS
 * to a host other than this computer, or that carry a token, a password or an email address.
 * The same address is reported once per rule.
 */
export function locateUserDataRisks(code: string, kind: 'script' | 'html'): UserDataRisk[] {
  const found: UserDataRisk[] = [];
  const seen = new Set<string>();
  let lineStarts: number[] | undefined;
  let masked: string | undefined;
  // In a script, a call or a quote blanked by the mask stands in a comment or a string.
  const inCode = (index: number) => kind === 'html' || (masked ??= maskStringsAndComments(code))[index] === code[index];
  const add = (rule: UserDataRule, match: string, index: number, detail: string) => {
    const key = `${rule}\0${match}`;
    if (seen.has(key)) return;
    seen.add(key);
    lineStarts ??= lineStartsOf(code);
    found.push({ match, rule, index, ...position(lineStarts, index), detail });
  };
  const insecure = (url: string, index: number) => {
    const m = UNENCRYPTED.exec(url);
    if (!m?.[2] || LOOPBACK.test(m[2])) return;
    const scheme = (m[1] as string).toLowerCase();
    add('insecure-request', url, index, `sends data to ${m[2]} over ${scheme}://, which is not encrypted. ${POLICY_HTTP}`);
  };

  if (kind === 'script') {
    for (const m of code.matchAll(REQUEST)) {
      const quote = m.index + m[0].length - 1;
      if (!inCode(m.index) || !inCode(quote)) continue;
      const url = literalAt(code, quote).match(/^[^\s"'`<>\\]*/)?.[0] ?? '';
      insecure(url, quote + 1);
    }
  } else {
    for (const m of code.matchAll(FORM)) {
      insecure(m[2] as string, m.index + m[0].length - (m[2] as string).length);
    }
  }
  for (const m of code.matchAll(URL_LITERAL)) {
    const url = m[2] as string;
    const what = dataInUrl(url);
    if (what && inCode(m.index)) add('data-in-url', url, m.index + 1, `${what} in the address. ${POLICY_URL}`);
  }
  return found.sort((a, b) => a.index - b.index);
}
