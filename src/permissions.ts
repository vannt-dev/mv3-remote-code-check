/**
 * The Chrome Web Store rejects an extension that asks for a permission it does not use ("Purple
 * Potassium"). Most permissions unlock one API, and a minifier cannot rename `chrome.cookies`, so a
 * permission whose API no script names is probably unused.
 *
 * It is a guess: the scripts are read as text. Whatever could hide a use counts as one, so the check
 * would rather say nothing than be wrong:
 *
 * - `chrome[name]` anywhere in the package, or a script that looks obfuscated: no permission is
 *   reported;
 * - the API object kept in a variable or passed on (`const c = chrome`): any property, key or
 *   string with the API's name counts as a use of it;
 * - an optional permission is used when a script asks for it by name;
 * - comments and strings are read like code. The tokenizer that blanks them can go wrong in rare
 *   minified code, and here that would turn a used permission into a warning.
 */
import { locate } from './files.ts';

/** The rule of a permission warning. */
export type PermissionRule = 'unused-permission';

/** A permission the manifest asks for that no script seems to use. */
export interface PermissionFinding {
  /** The permission, as the manifest writes it. */
  match: string;
  rule: PermissionRule;
  detail: string;
  /** Where it stands in manifest.json, 1-based. */
  line?: number;
  column?: number;
}

/** What shows that a permission is used: one of these is enough. */
interface Signs {
  /** Namespaces under `chrome` or `browser`. */
  api?: readonly string[];
  /** Words anywhere in a script, a page or a style sheet, as a regular expression. */
  words?: string;
  /** A key of the manifest that needs the permission. */
  manifest?: string;
  /** What was looked for, for the report; `chrome.<first api>` when left out. */
  what?: string;
}

// Permissions that unlock the namespace of the same name, and nothing else.
const SAME_NAME = [
  'alarms',
  'audio',
  'bookmarks',
  'browsingData',
  'certificateProvider',
  'contentSettings',
  'cookies',
  'debugger',
  'declarativeContent',
  'desktopCapture',
  'dns',
  'documentScan',
  'downloads',
  'fontSettings',
  'history',
  'identity',
  'idle',
  'loginState',
  'management',
  'offscreen',
  'pageCapture',
  'platformKeys',
  'power',
  'printerProvider',
  'printing',
  'printingMetrics',
  'privacy',
  'processes',
  'proxy',
  'publicSuffix',
  'readingList',
  'scripting',
  'search',
  'sessions',
  'tabCapture',
  'tabGroups',
  'topSites',
  'tts',
  'userScripts',
  'vpnProvider',
  'webAuthenticationProxy',
  'webNavigation',
  'webRequest',
] as const;

// Every event that hands over a tab: the user clicked the action or a menu item, or typed a shortcut.
const TAB_EVENTS = 'onClicked|onCommand|onInputEntered';
const DNR: Signs = { api: ['declarativeNetRequest'], manifest: 'declarative_net_request' };
const CLIPBOARD: Signs = { words: '[cC]lipboard\\w*|execCommand', what: 'navigator.clipboard or document.execCommand' };

/**
 * What to look for, for each permission this check knows. One that is not here is never reported:
 * `background` has nothing to look for, and new or Firefox-only permissions are not known.
 */
const SIGNS: ReadonlyMap<string, Signs> = new Map<string, Signs>([
  ...SAME_NAME.map((name): [string, Signs] => [name, { api: [name] }]),
  ['accessibilityFeatures.modify', { api: ['accessibilityFeatures'] }],
  ['accessibilityFeatures.read', { api: ['accessibilityFeatures'] }],
  [
    'activeTab',
    {
      // it lets a script into the current tab, or gives the tab's address, after a click or a shortcut
      api: ['tabs', 'scripting', 'windows', 'webRequest', 'declarativeNetRequest', 'tabCapture', 'pageCapture', 'debugger'],
      words: TAB_EVENTS,
      what: 'chrome.tabs, chrome.scripting or a click or shortcut event',
    },
  ],
  ['clipboardRead', CLIPBOARD],
  ['clipboardWrite', CLIPBOARD],
  ['contextMenus', { api: ['contextMenus', 'menus'] }],
  ['declarativeNetRequest', DNR],
  ['declarativeNetRequestFeedback', DNR],
  ['declarativeNetRequestWithHostAccess', DNR],
  ['downloads.open', { api: ['downloads'] }],
  ['downloads.shelf', { api: ['downloads'] }],
  ['downloads.ui', { api: ['downloads'] }],
  ['enterprise.deviceAttributes', { api: ['enterprise'] }],
  ['enterprise.hardwarePlatform', { api: ['enterprise'] }],
  ['enterprise.networkingAttributes', { api: ['enterprise'] }],
  ['enterprise.platformKeys', { api: ['enterprise'] }],
  ['favicon', { words: '_favicon', what: 'a /_favicon/ address' }],
  ['fileBrowserHandler', { api: ['fileBrowserHandler'], manifest: 'file_browser_handlers' }],
  ['fileSystemProvider', { api: ['fileSystemProvider'], manifest: 'file_system_provider_capabilities' }],
  ['gcm', { api: ['gcm', 'instanceID'] }],
  ['geolocation', { words: 'geolocation', what: 'navigator.geolocation' }],
  ['identity.email', { words: 'getProfileUserInfo', what: 'chrome.identity.getProfileUserInfo' }],
  ['nativeMessaging', { words: 'connectNative|sendNativeMessage', what: 'chrome.runtime.connectNative or sendNativeMessage' }],
  ['notifications', { api: ['notifications'], words: 'Notification|showNotification' }],
  ['sidePanel', { api: ['sidePanel'], manifest: 'side_panel' }],
  ['storage', { api: ['storage'], manifest: 'storage' }],
  ['system.cpu', { api: ['system'], what: 'chrome.system.cpu' }],
  ['system.display', { api: ['system'], what: 'chrome.system.display' }],
  ['system.memory', { api: ['system'], what: 'chrome.system.memory' }],
  ['system.storage', { api: ['system'], what: 'chrome.system.storage' }],
  [
    'tabs',
    {
      api: ['tabs', 'windows', 'sessions'],
      // a tab also comes with an event, or as the sender of a message
      words: `${TAB_EVENTS}|(?<=\\.)tab|(?<=[{,]\\s{0,20})tab(?=\\s*[,:}])`,
      what: 'chrome.tabs, chrome.windows or a tab from an event',
    },
  ],
  ['ttsEngine', { api: ['ttsEngine'], manifest: 'tts_engine' }],
  [
    'unlimitedStorage',
    {
      api: ['storage'],
      words: 'indexedDB|IDBFactory|caches|getDirectory',
      what: 'chrome.storage, IndexedDB, Cache Storage or private files',
    },
  ],
  ['webRequestAuthProvider', { api: ['webRequest'] }],
  ['webRequestBlocking', { api: ['webRequest'] }],
]);

const POLICY = 'The Chrome Web Store rejects a permission that is not used (Purple Potassium)';

/** `chrome` or `browser` as a word of its own, also after a dot. */
const API_OBJECT = /(?<![\w$])(?:chrome|browser)(?![\w$])/g;
// What may stand right after it, read from a short piece of the text.
const MEMBER = /^\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/;
const LITERAL_INDEX = /^\s*(?:\?\.)?\s*\[\s*(["'`])([\w$]+)\1\s*\]/;
// a name or an expression; not a[0], nor the class of a regular expression (/chrome[-\w]*/)
const INDEX = /^\s*(?:\?\.)?\s*\[\s*[A-Za-z_$("'`]/;
const VALUE_ENDS = /^(?:[;,)}\]:]|\|\||\?\?|$)/;
const VALUE_STARTS = /(?:[=(,:?&|[{>.]|\b(?:return|await|yield|in|of))$/;
const TAKEN_OUT = /^\s*:\s*[\w$]+[^{}]*\}\s*(?:=(?!=)|\)\s*(?:=>|\{))/;
const NAMED_INDEX = /[\w$)\].]\s*\[\s*["'`]$/;

/** How much of the text around a word is looked at. */
const NEAR = 100;
/** How far after an API's name webextension-polyfill's table says how many arguments a method has. */
const TABLE = 200;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads the manifest's permissions, then every script, and says which permissions no script uses. */
export class PermissionUses {
  /** Set when a script can use an API without naming it: no permission is reported then. */
  hidden = false;
  /** Whether there is a permission left to look for. */
  get looking(): boolean {
    return !this.hidden && this.asked.size > this.found.size;
  }
  /** The permissions to look for, each with the manifest key that asks for it. */
  private readonly asked = new Map<string, string>();
  private readonly found = new Set<string>();
  // Names read off `chrome` itself, and names that count when it was also put in a variable.
  private readonly direct = new Set<string>();
  private readonly loose = new Set<string>();
  private passedOn = false;
  private readonly looseNames: RegExp | undefined;
  private readonly manifestText: string;

  constructor(manifestText: string) {
    this.manifestText = manifestText;
    let manifest: unknown;
    try {
      manifest = JSON.parse(manifestText);
    } catch {
      return;
    }
    // `app`: a Chrome App, which has other APIs
    if (!isObject(manifest) || manifest.app !== undefined) return;
    for (const key of ['permissions', 'optional_permissions']) {
      const list = manifest[key];
      if (!Array.isArray(list)) continue;
      for (const permission of list) {
        if (typeof permission !== 'string' || this.asked.has(permission)) continue;
        const signs = SIGNS.get(permission);
        if (signs && !(signs.manifest && manifest[signs.manifest] !== undefined)) this.asked.set(permission, key);
      }
    }
    const names = [...new Set([...this.asked.keys()].flatMap((permission) => SIGNS.get(permission)?.api ?? []))].join('|');
    if (names) this.looseNames = new RegExp(`\\.\\s*(${names})(?![\\w$])|[{,]\\s*(${names})\\s*[,}:=]|(["'\`])(${names})\\3`, 'g');
  }

  /** Takes in a script, a page or a style sheet of the package. */
  read(text: string): void {
    if (!this.looking) return;
    for (const m of text.matchAll(API_OBJECT)) this.readObject(text, m.index, m[0]);
    if (this.looseNames) {
      for (const m of text.matchAll(this.looseNames)) {
        const name = m[1] ?? m[2] ?? m[4];
        if (name && !this.loose.has(name) && !inPolyfillTable(text, m.index, name)) this.loose.add(name);
      }
    }
    for (const [permission, key] of this.asked) {
      if (this.found.has(permission)) continue;
      const words = SIGNS.get(permission)?.words;
      if (words && new RegExp(`(?<![\\w$])(?:${words})(?![\\w$])`).test(text)) this.found.add(permission);
      if (key === 'optional_permissions' && ['"', "'", '`'].some((q) => text.includes(q + permission + q))) this.found.add(permission);
    }
  }

  // One `chrome` or `browser`: which namespace is read off it, or whether it goes somewhere else.
  private readObject(text: string, index: number, word: string): void {
    const after = text.slice(index + word.length, index + word.length + NEAR);
    const member = MEMBER.exec(after)?.[1] ?? LITERAL_INDEX.exec(after)?.[2];
    if (member) {
      this.direct.add(member);
      return;
    }
    if (INDEX.test(after)) {
      this.hidden = true;
      return;
    }
    if (this.passedOn) return;
    const before = text.slice(Math.max(0, index - NEAR), index).trimEnd();
    const rest = after.trimStart();
    // globalThis["chrome"]
    if (/^["'`]\s*\]/.test(after) && NAMED_INDEX.test(before)) this.passedOn = true;
    if (!VALUE_STARTS.test(before) || before.endsWith('process.')) return;
    // the key of an object ({chrome:49}) is another thing than a value (a?chrome:b), but for the
    // one that takes it out of the global object: const{chrome:c}=globalThis, ({chrome:c})=>
    if (rest.startsWith(':') && /[{,]$/.test(before)) {
      this.passedOn = TAKEN_OUT.test(text.slice(index + word.length, index + word.length + 2 * NEAR));
      return;
    }
    const lineEnds = /^[^\S\n]*\n\s*[\w$]/.test(after);
    if (VALUE_ENDS.test(rest) || lineEnds) this.passedOn = true;
  }

  private isUsed(permission: string): boolean {
    if (this.found.has(permission)) return true;
    return (SIGNS.get(permission)?.api ?? []).some((name) => this.direct.has(name) || (this.passedOn && this.loose.has(name)));
  }

  /** The permissions no script read so far uses, in the order of the manifest. */
  unused(): PermissionFinding[] {
    if (this.hidden) return [];
    return [...this.asked]
      .filter(([permission]) => !this.isUsed(permission))
      .map(([permission, key]) => {
        const signs = SIGNS.get(permission);
        const what = signs?.what ?? `chrome.${signs?.api?.[0]}`;
        return {
          match: permission,
          rule: 'unused-permission' as const,
          detail: `${key} asks for ${permission}, but no script names ${what}. This is a guess from the text of the scripts. ${POLICY}`,
          ...locate(this.manifestText, permission),
        };
      });
  }
}

// webextension-polyfill lists every API it wraps, each method with its number of arguments:
// {"alarms":{"clear":{"minArgs":0,...}}}. A name in that table is no use of the API.
function inPolyfillTable(text: string, index: number, name: string): boolean {
  const end = text.indexOf(name, index) + name.length;
  return /^["'`]?\s*:\s*\{[^;=]*minArgs/.test(text.slice(end, end + TABLE));
}
