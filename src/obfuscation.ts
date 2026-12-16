/**
 * Signs that a script was obfuscated rather than minified. The Chrome Web Store rejects obfuscated
 * code ("Red Titanium"), and allows minified code. Each sign is one that obfuscators such as
 * javascript-obfuscator or Dean Edwards' packer leave and a minifier (terser, esbuild, swc, uglify)
 * does not.
 */
import { lineStartsOf, position } from './patterns.ts';

/** The rule of an obfuscation warning. */
export type ObfuscationRule = 'obfuscated-code';

/** A script that looks obfuscated: where the first sign stands, and every sign in a few words. */
export interface ObfuscationSign {
  /** The text of the first sign, e.g. `_0x5da8dd`. */
  match: string;
  /** Offset of that sign in the text. */
  index: number;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  /** The signs found, each in a few words. */
  reasons: string[];
}

interface Sign {
  match: string;
  index: number;
  reason: string;
}

/** Names such as `_0x5da8dd`: a minifier writes `a`, `b`, `Ke`, never these. */
const HEX_NAME = /(?<![\w$])_0x[0-9a-f]{4,}(?![\w$])/gi;
const HEX_NAMES_MIN = 10;

/** The string array, shuffled at load until a checksum matches: `while(!![]){try{…['push'](a['shift']())`. */
const ROTATE_LOOP = /while\s*\(\s*!!\[\]\s*\)\s*\{\s*try\s*\{/;
const ROTATE_STEP = /\[\s*(['"])push\1\s*\]\s*\(\s*[\w$]+\s*\[\s*(['"])shift\2\s*\]\s*\(\s*\)\s*\)/;

/** Debug protection: a `debugger` statement built at run time, `…['constructor']('debu'+'gger')`. */
const DEBUGGER_TRAP = /(['"])debu\1\s*\+\s*(['"])gger\2|constructor['"]?\]?\s*\(\s*(['"])debugger\3\s*\)/;

/** Self-defending code: it reads its own source and stops working once the source is reformatted. */
const SELF_DEFENDING = /\(\(\(\.\+\)\+\)\+\)\+\$|function\\x20\*\\x5c\(\\x20\*\\x5c\)|function \*\\\\\( \*\\\\\)/;

/**
 * Dean Edwards' /packer/: the code is a word list rebuilt by a decoder at run time,
 * `eval(function(p,a,c,k,e,r){…` (also `e,d`). Not in a string: an unpacker may hold the start.
 */
const PACKER = /(?<![\w$.'"`])eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,\s*[\w$]+\s*\)/;

/** Numbers: obfuscators write every one in hex (`0x1`, `0xe`), a minifier writes `1` and `14`. */
const NUMBER = /(?<![\w$.])(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w$])/g;
const HEX_NUMBERS_MIN = 5;
const HEX_NUMBERS_SHARE = 0.5;

/** A printable ASCII character escaped in a string (`\x20` for a space): needless, and what obfuscators do. */
const PRINTABLE_ESCAPE = /\\x(?:[2-6][0-9a-fA-F]|7[0-9a-eA-E])|\\u00(?:[2-6][0-9a-fA-F]|7[0-9a-eA-E])/g;
const PRINTABLE_ESCAPES_MIN = 10;

/** Letters and digits escaped in strings (`'\x73\x65\x74'` for `'set'`): no minifier writes these. */
const LETTER_ESCAPE =
  /\\x(?:3[0-9]|4[1-9a-fA-F]|5[0-9aA]|6[1-9a-fA-F]|7[0-9aA])|\\u00(?:3[0-9]|4[1-9a-fA-F]|5[0-9aA]|6[1-9a-fA-F]|7[0-9aA])/g;
const LETTER_ESCAPES_MIN = 50;
/** And at least one in this many characters, so a large bundle does not add up to it by chance. */
const LETTER_ESCAPES_PER = 1000;

const first = (re: RegExp, text: string, reason: string): Sign | undefined => {
  const m = re.exec(text);
  return m ? { match: m[0], index: m.index, reason } : undefined;
};

/** The signs of obfuscation in a script, or undefined when it looks like plain or minified code. */
export function detectObfuscation(text: string): ObfuscationSign | undefined {
  // signs that alone are enough
  const strong: Sign[] = [];
  const hexNames = [...text.matchAll(HEX_NAME)];
  const distinct = new Set(hexNames.map((m) => m[0].toLowerCase()));
  if (distinct.size >= HEX_NAMES_MIN && hexNames[0]) {
    strong.push({ match: hexNames[0][0], index: hexNames[0].index, reason: `${distinct.size} names like ${hexNames[0][0]}` });
  }
  const loop = ROTATE_LOOP.exec(text);
  if (loop && ROTATE_STEP.test(text)) {
    strong.push({ match: loop[0], index: loop.index, reason: 'an array of strings rotated at load time' });
  }
  const trap = first(DEBUGGER_TRAP, text, 'a debugger trap built at run time');
  if (trap) strong.push(trap);
  const selfDefending = first(SELF_DEFENDING, text, 'self-defending code that checks its own source');
  if (selfDefending) strong.push(selfDefending);
  const packed = first(PACKER, text, 'packed by a packer that rebuilds the code at run time');
  if (packed) strong.push(packed);
  const letters = [...text.matchAll(LETTER_ESCAPE)];
  const manyLetters = letters.length >= LETTER_ESCAPES_MIN && letters.length >= text.length / LETTER_ESCAPES_PER;
  if (manyLetters && letters[0]) {
    const [m] = letters;
    strong.push({ match: m[0], index: m.index, reason: `${letters.length} letters and digits escaped in strings, such as ${m[0]}` });
  }

  // signs that count only together
  const weak: Sign[] = [];
  let hex = 0;
  let all = 0;
  let firstHex: RegExpExecArray | undefined;
  for (const m of text.matchAll(NUMBER)) {
    all++;
    if (m[0][1] === 'x' || m[0][1] === 'X') {
      hex++;
      firstHex ??= m;
    }
  }
  if (firstHex && hex >= HEX_NUMBERS_MIN && hex >= all * HEX_NUMBERS_SHARE) {
    weak.push({ match: firstHex[0], index: firstHex.index, reason: `${hex} of ${all} numbers written in hex` });
  }
  const escapes = [...text.matchAll(PRINTABLE_ESCAPE)];
  // escaped letters, already a sign of their own, are not counted twice
  if (escapes.length >= PRINTABLE_ESCAPES_MIN && escapes[0] && !manyLetters) {
    weak.push({
      match: escapes[0][0],
      index: escapes[0].index,
      reason: `${escapes.length} plain characters escaped in strings, such as ${escapes[0][0]}`,
    });
  }

  if (!strong.length && weak.length < 2) return undefined;
  const signs = [...strong, ...weak];
  // the first strong sign in the text, else the first of the others
  const [lead] = (strong.length ? strong : weak).slice().sort((a, b) => a.index - b.index);
  if (!lead) return undefined;
  return { match: lead.match, index: lead.index, ...position(lineStartsOf(text), lead.index), reasons: signs.map((s) => s.reason) };
}
