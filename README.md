# mv3-remote-code-check

Reads a built browser extension the way the Chrome Web Store review does, and fails when the package
names **remotely hosted code**, which Manifest V3 forbids.

The review reads the package; it does not run it. A script address on another host is a violation
wherever it stands, including a branch of a bundled library that your extension never calls. That is
how [Universal File Converter](https://github.com/vannt-dev/browser-extension) 1.1.3 was rejected
("Blue Argon"), over jsPDF's PDFObject address on cdnjs, which the extension never used. tesseract.js
carries the same kind of address in its default worker, core and language paths. This tool finds such
addresses before you upload the package, so the review does not have to.

It works as a CLI, a GitHub Action and a Vite / Rollup plugin, written in TypeScript with types for
the API and the plugin. It has no runtime dependencies.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/vannt-dev/mv3-remote-code-check/main/docs/diagrams/overview-dark.svg">
  <img alt="mv3-remote-code-check reads a built extension folder, .zip or .crx (with the allow and exclude settings) as the Store review does, finds remote script addresses, a manifest CSP that allows remote sources and dynamic code, names the npm package each came from, and writes a report and an exit code that fails the build on remote code; its Vite plugin also strips CDN addresses from the bundle." src="https://raw.githubusercontent.com/vannt-dev/mv3-remote-code-check/main/docs/diagrams/overview-light.svg">
</picture>

## What it reports

| Rule                 | Example                                                                             |
| -------------------- | ----------------------------------------------------------------------------------- |
| `cdn-address`        | any address on a script CDN (cdnjs, jsDelivr, unpkg, esm.sh, …)                     |
| `remote-script-file` | `https://example.com/lib.js`, `//host/x.mjs`, `https://host/core.wasm`, `….js.gz`   |
| `script-tag`         | `<script src="https://…">`                                                          |
| `script-tag-built`   | `'<script src="' + url + '">'`, an address put together at run time                 |
| `manifest-csp`       | `content_security_policy.extension_pages` allowing a source that is not the package |

It reads `.js`, `.mjs`, `.cjs`, `.html`, `.css`, `.json`, `.svg` and `.xhtml` files, from a folder, a
`.zip` or a `.crx`. It skips `node_modules`, and links to a page that shows a source file
(`github.com/<owner>/<repo>/blob/…`, a common credit comment in libraries), because such a page is
HTML, not a script. Calls to an API (`fetch('https://api…')`) and stylesheets such as Google Fonts are
not code and are not reported.

### Warning: dynamic code

| Rule           | Example                                                                   |
| -------------- | ------------------------------------------------------------------------- |
| `dynamic-code` | `eval(code)`, `new Function("a", "return a")`, `setTimeout("tick()", 10)` |

The content security policy of Manifest V3 extension pages has no `'unsafe-eval'`, so such code
throws when it runs. It is not remotely hosted code, so it is a **warning**: it is listed in every
format but does not change the exit code. Pass `--fail-on-dynamic-code` (or the action's
`fail-on-dynamic-code: 'true'`) to fail on it too. The Vite plugin does not fail the build on it.

It reads `.js`, `.mjs` and `.cjs` files, with the contents of strings, comments and regular
expressions left out, so `"eval() is off"` or `// no eval(x)` are not reported. It covers
`eval(…)` bare or on `window`, `self` or `globalThis` (not `vm.eval(…)` or a method named `eval`),
`new Function(…)`, and `setTimeout` / `setInterval` given a string literal or template. It does not
see `Function("…")` without `new`, indirect eval such as `(0, eval)(x)`, or a timer given a variable
that holds a string. `--allow` and `--exclude` apply to warnings as well; a script that runs only in
a sandboxed page (`sandbox.pages` in the manifest), where eval is allowed, is one to `--exclude`.

### Warning: files the manifest names

| Rule            | Example                                                                    |
| --------------- | -------------------------------------------------------------------------- |
| `missing-file`  | `"service_worker": "background.js"` with no `background.js` in the package |
| `case-mismatch` | `"icons": { "16": "icon.png" }` when the package has `Icon.png`            |

The manifest's own references are checked against the files of the package: the background service
worker, scripts and page, `content_scripts` `js` and `css`, the popup, options, DevTools, side panel,
sandbox and `chrome_url_overrides` pages, every icon (`icons`, `action`, `browser_action`,
`page_action`), `web_accessible_resources`, `declarative_net_request` rule files,
`storage.managed_schema` and, for `default_locale`, `_locales/<locale>/messages.json`. Manifest V2
forms are read too. Chrome does not load an extension whose content script or icon is missing, and a
missing page or service worker breaks when it is opened. A name that differs only in case works on
Windows and macOS, whose disks ignore case, and breaks on Linux and ChromeOS.

These are **warnings**, like dynamic code: listed in every format (`::warning` annotations, SARIF
level `warning`, the `warnings` array in JSON) and never a change to the exit code, also with
`--fail-on-dynamic-code`. Paths are read from the manifest's folder; a leading `/`, a `?query` and a
`#fragment` are ignored. Globs (`images/*`), folders, addresses, `__MSG_…__` messages and paths in
`node_modules` are not checked. `--allow <path>` leaves a reference out; `--exclude` does not make a
file missing, it only stops the file from being read. The Vite plugin does not fail the build on
them.

### Warning: file names with backslashes

| Rule             | Example                                                                       |
| ---------------- | ----------------------------------------------------------------------------- |
| `backslash-path` | a `.zip` entry named `icons\icon-16x16.png` instead of `icons/icon-16x16.png` |

The ZIP format splits folders with `/` only. `Compress-Archive` in Windows PowerShell 5.1 writes `\`
instead, and Chrome may then not find those files. One warning per package gives the count, the first
few names and the fix: zip with forward slashes, e.g. with Windows
`tar.exe -a -c -f ext.zip manifest.json icons js` run in the build folder, or with 7-Zip. The manifest
check reads such a name as if it had `/`, so it does not also report the files as missing. Like the
other warnings it never changes the exit code; `--allow <text>` leaves out the names that contain the
text, and `--exclude` globs (written with `/`) match these names too.

### Warning: obfuscated code

| Rule              | Example                                                                           |
| ----------------- | --------------------------------------------------------------------------------- |
| `obfuscated-code` | `function _0x4de8(_0x2237,_0xc179){…}`, `while(!![]){try{…['push'](a['shift']())` |

The Chrome Web Store rejects obfuscated code (the "Red Titanium" rejection) and allows minified code.
A `.js`, `.mjs` or `.cjs` file is reported once when it carries one of these signs of an obfuscator
such as javascript-obfuscator:

- ten or more names like `_0x5da8dd`;
- an array of strings rotated at load time (`while(!![]){try{…['push'](a['shift']())`);
- a `debugger` trap built at run time (`'debu'+'gger'`), or self-defending code that reads its own
  source;
- code packed by Dean Edwards' packer (`eval(function(p,a,c,k,e,r){…`, also `e,d`);
- letters and digits escaped in strings (`'\x73\x65\x74'` for `'set'`), at least 50 and one in every
  1000 characters;

or both of these: most numbers written in hex (`0x1`, `0xe`) and ten or more plain characters escaped
in strings (`\x20` for a space). Minifiers (terser, esbuild, swc, uglify) leave none of these signs:
about 25 000 files of npm packages (bundles, minified builds and sources) give no warning.

The warning names the file, where the first sign stands and every sign found. Like the other warnings
it never changes the exit code, also with `--fail-on-dynamic-code`. `--exclude <glob>` skips a file;
`--allow <text>` leaves out a file whose first sign contains the text (`--allow _0x`). It does not read
scripts inline in HTML, and an obfuscator that leaves other signs can pass unseen.

### Warning: user data sent over plain HTTP or put in a URL

| Rule               | Example                                                                            |
| ------------------ | ---------------------------------------------------------------------------------- |
| `insecure-request` | `fetch("http://api.example.com/save")`, `<form action="http://forms.example.com">` |
| `data-in-url`      | `"https://api.example.com/me?access_token="+t`, `"…?email=me%40example.com"`       |

The Chrome Web Store asks extensions to send user data encrypted and not to put it in URL query
parameters, even over HTTPS, since servers log them (the "Purple Copper" rejection).

- `insecure-request`: a script calls `fetch`, `navigator.sendBeacon`, `XMLHttpRequest`'s
  `open(method, url)`, `new WebSocket` or `new EventSource` with an `http://` or `ws://` address on
  another host, or a page has a `<form action="http://…">`. `localhost`, `*.localhost`, `127.x.x.x`,
  `[::1]` and `0.0.0.0` are left out. Other `http://` addresses (XML namespaces, licence links) send
  nothing and give no warning.
- `data-in-url`: an address in quotes carries a user name and password (`https://bob:pw@host`), a
  query or fragment parameter named `token`, `access_token`, `api_key`, `apikey`, `client_secret`,
  `secret`, `password`, `pwd`, `email`, `session_id` or `jwt` (also with no value yet: `?token=${t}`),
  an email address or a JSON Web Token as a value.

Each address is reported once per file and rule, at the address. About 14 000 files of npm packages
(209 MB of bundles, minified builds and sources) give five warnings, all real tokens in test files.
Like the other warnings it never changes the exit code, also with `--fail-on-dynamic-code`;
`--allow <text>` leaves out addresses that contain the text (`--allow api.example.com`). An address
held in a variable, or whose host is put together at run time (`"http://"+host`), is not seen, nor
are requests made by other libraries' functions (`axios.post`, `$.ajax`).

### Warning: permissions with no use found

| Rule                | Example                                                                    |
| ------------------- | -------------------------------------------------------------------------- |
| `unused-permission` | `"permissions": ["cookies"]` when no script of the package names `cookies` |

The Chrome Web Store rejects an extension that asks for a permission it does not use (the "Purple
Potassium" rejection). Most permissions unlock one API, and a minifier cannot rename
`chrome.cookies`, so a permission in `permissions` or `optional_permissions` whose API no script or
page names is probably unused.

**It is a guess**, and it would rather say nothing than be wrong:

- `chrome[name]` or `browser[name]` anywhere in the package, or a script that looks obfuscated, turns
  the check off for the whole package. So does a script or page that the manifest names and the
  package lacks, and a folder with sources (`.ts`, `.tsx`, `.vue`, …) rather than a build.
- When a script puts the API object in a variable or passes it on (`const api = chrome`, as
  `webextension-polyfill` does), any property, key or string with the API's name counts as a use:
  `window.history` then hides an unused `history`.
- Comments and strings are read like code, and files left out with `--exclude` are read for this check.
- `activeTab` counts as used by `chrome.tabs`, `chrome.scripting` and similar APIs, or by a click,
  menu or shortcut event; `tabs` by anything that hands over a tab. An optional permission counts as
  used when a script asks for it by name.
- Host patterns, `background`, and permissions the tool does not know are never reported. A manifest
  key that needs the permission (`side_panel`, `declarative_net_request`, …) is a use of it.

On the 304 extensions of Google's `chrome-extensions-samples` it gives three warnings, all correct, and
none on the released packages of 12 popular extensions (uBlock Origin, Dark Reader, Stylus, …). The
other side: it says nothing about a permission whose API is used but not needed (`tabs`, when no
script reads a tab's address). Like the other warnings it never changes the exit code;
`--allow cookies` leaves a permission out.

### Which npm package it came from

A finding in a bundle such as `dist/vendor.js` names the npm package it came from when it can, so
you know which dependency to update, configure or replace:

```
  vendor.js:1:48213  https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/worker.min.js  (address on a script CDN)
      from npm package tesseract.js@5.1.1 via source map
```

- **Source map (certain).** When the file has a source map (a `//# sourceMappingURL=` comment, an
  inline `data:` map, or `<file>.map` beside it), the finding's line and column are mapped back to
  the original file. If that file lies in `node_modules/<name>` (also `@scope/name`, pnpm's
  `.pnpm/<name>@<version>/node_modules/<name>`, and nested `node_modules`, where the innermost
  counts), that package is named. The version comes from a pnpm path, or from the package's
  `package.json` when the scanned folder sits in the project (a `.zip` or `.crx` gives only the pnpm
  version). A finding the map places in your own code names no package.
- **Bundler comment (a guess).** Without a map, the module comments that esbuild
  (`// node_modules/x/index.js`) and webpack in development mode (`/***/ "./node_modules/x/…"`) write
  are read, and the last one before the finding is taken. The line then reads
  `probably from npm package x (guessed from a bundler comment)`. Minified bundles have no such
  comments; build with source maps for an answer there (Vite / Rollup `build.sourcemap`, esbuild
  `--sourcemap`, webpack `devtool`).

In `--format json` the finding has a `package` field (`name`, `version` when known, `via`:
`source-map` or `module-comment`, and the `source` path); in `sarif` the result has the properties
`npmPackage`, `npmPackageVersion`, `npmPackageVia` and `npmPackageSource`; `github` annotations and
the Markdown summary name the package too. It never changes the exit code.

### Fix hints for known SDKs

Some SDKs are a common cause of a "Blue Argon" rejection, and their makers document a build or an
entry point without the remote scripts. When a finding is one of their addresses, the report adds
that fix and a link to the page that documents it:

```
  bg.js:1:116770  https://apis.google.com/js/api.js  (script file on another host)
      from npm package @firebase/auth@1.13.11 via source map
      fix: Firebase Authentication: Import from 'firebase/auth/web-extension' instead of 'firebase/auth' (Firebase 10.8.0 or later). Popup, redirect and reCAPTCHA sign-in then need an offscreen document. See https://firebase.google.com/docs/auth/web/chrome-extension
```

| SDK                     | Addresses                                                                       | Fix                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Amplitude Browser SDK   | autocapture scripts on `cdn.amplitude.com` from `@amplitude/analytics-browser`  | import `@amplitude/analytics-browser/lite` (2.49.0+), which has no autocapture                       |
| Firebase Authentication | gapi and reCAPTCHA scripts from `firebase`, `@firebase/auth` or `@firebase/app` | import `firebase/auth/web-extension` (10.8.0+); popup and reCAPTCHA flows need an offscreen document |
| Mixpanel                | `cdn.mxpnl.com/…` from `mixpanel-browser`                                       | without session replay, import `mixpanel-browser/src/loaders/loader-module-core` (2.54.0+)           |
| Google Analytics        | `googletagmanager.com/gtag/js`, `google-analytics.com/analytics.js`             | send events with the GA4 Measurement Protocol                                                        |

The hint is given when the finding comes from that SDK's package (by source map or bundler
comment). Amplitude, Mixpanel and Google Analytics addresses are the SDK's own, so they get the hint
also when the package is not known; the gapi and reCAPTCHA addresses do not, since other libraries
load them too. A hint is advice to check against your version of the SDK, not a promise that the
review passes: rebuild and run the check again.

In `--format json` such a finding has a `hint` field (`sdk`, `text`, `url`); in `sarif` the result
has the properties `fixSdk`, `fixHint` and `fixUrl`; `github` annotations and the Markdown summary
carry the hint too. It never changes the exit code. The list is `KNOWN_SDKS` in the API.

## Where the package can send data

The Privacy tab of the Chrome Web Store asks which data the extension collects and why it needs each
host. Data collected by a bundled library counts too, and a declaration that does not match the code
is the "Purple Argon" rejection. `--data-report` adds a list to work from:

```sh
npx mv3-remote-code-check my-extension-1.2.0.zip --data-report
```

```
my-extension-1.2.0.zip: where this package can send data
  Requests to a host written in the scripts: 1
    https://api.example.com  fetch, sendBeacon  background.js:1:1, 1:76
  Requests whose address is not written out, to check by hand: 2
    background.js:1:153, 1:167  fetch
      hosts named in the file: o123.ingest.sentry.io, sync.example.com
  Loaded by pages and style sheets: 1
    https://fonts.googleapis.com  link  popup.html:4:5
  Signs of analytics and error-reporting SDKs: 1
    Sentry  o123.ingest.sentry.io  background.js
  Hosts the manifest asks for: 1
    host_permissions  https://*.example.com/*
```

- **Requests**: the address given to `fetch`, `navigator.sendBeacon`, `XMLHttpRequest`,
  `new WebSocket` or `new EventSource`, and `<form action>` in a page. A host put together at run
  time is shown as far as it is written (`https://eu-…`). Files of the package (`fetch("data.json")`,
  `chrome.runtime.getURL`) are left out.
- **Address not written out**: `fetch(url)` says nothing about where it goes, and most code is like
  that, so these calls are listed for you to look at, with the `https://` and `wss://` hosts named in
  the same file. Many are libraries that read the package's own files.
- **Loaded by pages**: images, fonts, styles, scripts and frames from other hosts, in `.html` and
  `.css` files.
- **SDKs**: Amplitude, Application Insights, Bugsnag, Datadog, FullStory, Google Analytics, Heap,
  Hotjar, LogRocket, Microsoft Clarity, Mixpanel, New Relic, OpenReplay, Plausible, PostHog, Raygun,
  Rollbar, Segment, Sentry, Statsig and TrackJS, by the address they send to, or by their npm package
  in a source map or a bundler comment. An extension that blocks trackers names such addresses
  without using the SDK.
- **Hosts of the manifest**: `host_permissions`, `optional_host_permissions`, the matches of
  `content_scripts`, and the patterns Manifest V2 keeps in `permissions`.

It is a list to read, not a check: it never changes the exit code, `--allow` does not shorten it, and
`--exclude` leaves files out of it. `text` and `github` print it after the usual report, `json` has
all of it in `dataReport`, and `--summary` gets it as Markdown. SARIF has no place for it, so
`--format sarif` needs `--summary` with it.

It cannot list what it does not see: requests through a copy of `fetch` (`const f = fetch`), an
address set as the `src` of an image in a script, WebRTC, scripts inline in a page, and what a server
does with the data. "None" means none was found in the text, not that nothing is sent.

## CLI

The CLI, the plugin and the API need Node.js 22.18 or newer.

```sh
npx mv3-remote-code-check dist
npx mv3-remote-code-check my-extension-1.2.0.zip --format github
```

```
dist: 1 reference(s) to remotely hosted code, which Manifest V3 forbids
  chunks/vendor-pdf.js:1:48213  https://cdnjs.cloudflare.com/ajax/libs/pdfobject/2.1.1/pdfobject.min.js  (address on a script CDN)
```

| Option                      | Meaning                                                                       |
| --------------------------- | ----------------------------------------------------------------------------- |
| `--format <f>`              | `text` (default), `json`, `github` (annotations) or `sarif` (code scanning)   |
| `--allow <text>`            | leave out findings that contain this text (repeatable)                        |
| `--exclude <glob>`          | leave out files matching the glob, `*` one segment, `**` any (repeatable)     |
| `--summary <file>`          | also append a Markdown report there, e.g. `$GITHUB_STEP_SUMMARY`              |
| `--fail-on-dynamic-code`    | exit 1 on `dynamic-code` warnings too, and report them as errors              |
| `--no-fail-on-dynamic-code` | keep them warnings, even when the config file says otherwise                  |
| `--data-report`             | also list [where the package can send data](#where-the-package-can-send-data) |
| `--config <file>`           | read the settings from this file instead of looking for one                   |
| `--no-config`               | do not read a config file                                                     |

With several paths, `--format json` prints one array with a report per path. Every path is read
before anything is printed: if one cannot be read, the command exits 2 with the error and no report.

The exit code is 0 when the package is clean, 1 when remotely hosted code was found, and 2 on a usage
error, an unreadable package or a bad config file. `dynamic-code` warnings leave it at 0 unless
`--fail-on-dynamic-code` is given; `missing-file`, `case-mismatch`, `backslash-path`, `obfuscated-code`,
`insecure-request`, `data-in-url` and `unused-permission` warnings always do. In `--format json` they are in a `warnings` array next to
`findings`; in `github` and `sarif` they have the level `warning` (`error` with the flag).

### Config file

So that CI and local runs check the same way without long command lines, put the settings in
`mv3-remote-code-check.config.json`:

```json
{
  "paths": ["dist"],
  "exclude": ["**/*.map", "sandbox/**"],
  "allow": ["https://example.com/known.js"],
  "format": "text",
  "failOnDynamicCode": true
}
```

Then `npx mv3-remote-code-check` with no arguments checks `dist` with those settings. The same object
can instead sit under a `"mv3RemoteCodeCheck"` key in `package.json`.

- **Where it is looked for:** in the current folder, then each folder above it, up to the repository
  root (the folder that holds `.git`). In each folder the config file comes before `package.json`;
  the first one found is used. `--config <file>` names one (a `package.json` is read for its key),
  and `--no-config` reads none.
- **Keys:** `paths`, `allow` and `exclude` (arrays of strings), `format` (`text`, `json`, `github` or
  `sarif`) and `failOnDynamicCode` (`true` or `false`). `paths` are read from the config file's
  folder, wherever the command runs; `exclude` globs match inside the package, as on the command line.
- **Precedence:** command-line flags, then the config file, then the defaults. Paths given on the
  command line replace the config's `paths`, `--format` replaces `format`, and
  `--fail-on-dynamic-code` / `--no-fail-on-dynamic-code` replace `failOnDynamicCode`. `--allow` and
  `--exclude` **add to** the config's lists rather than replace them, so the exceptions the project
  keeps in the file always apply; use `--no-config` to drop them.
- **Errors:** a key the tool does not know is a warning on stderr and is ignored. A file that is not
  valid JSON, is not an object, or has a value of the wrong type stops the run with exit code 2. A
  `package.json` met during the search that is not valid JSON is skipped with a warning, so it never
  stops a run that did not ask for a config; one with a wrong `"mv3RemoteCodeCheck"` key does.

## GitHub Action

```yaml
- run: npm run build
- uses: vannt-dev/mv3-remote-code-check@v0
  with:
    path: dist # or the .zip you upload; one path a line
    # allow: |
    #   https://example.com/known.js
    # exclude: '**/*.map'
    # fail: 'false'   # report only
    # fail-on-dynamic-code: 'true'   # also fail on eval / new Function
    # data-report: 'true'   # where the package can send data, in the job summary
    # config: ci/mv3-check.json   # or 'false' to read no config file
```

The action reads the [config file](#config-file) the same way, from the workspace, so with one in
the repository `uses: vannt-dev/mv3-remote-code-check@v0` needs no inputs at all. An input that is
set wins over the file: `path` replaces its `paths`, `fail-on-dynamic-code` (`'true'` or `'false'`)
replaces `failOnDynamicCode`, and `allow` / `exclude` add to its lists. The action always writes
`github` annotations and the job summary, so the file's `format` does not apply there.

Findings are shown as annotations and in the job summary. The output `found` is `'true'` when
remotely hosted code was found (or dynamic code, with `fail-on-dynamic-code`). The action builds the checker from its own checkout (about 15 seconds) and
needs only the `node` of the runner.

To keep findings in the repository's **Security → Code scanning** tab instead, write SARIF and upload it:

```yaml
- run: npx mv3-remote-code-check dist --format sarif > remote-code.sarif || true
- uses: github/codeql-action/upload-sarif@v4
  with:
    sarif_file: remote-code.sarif
```

A finding in a folder points at the file, line and column; one in a `.zip` or `.crx` points at the
archive and names the file inside it.

## Vite / Rollup plugin

```js
import { remoteCodeGuard } from 'mv3-remote-code-check/vite';

export default defineConfig({
  plugins: [
    // ...your other plugins, including ones that copy files into the output folder
    remoteCodeGuard(), // last, so its check sees what the others wrote
  ],
});
```

- `strip` (default `true`): removes addresses on script CDNs from every chunk. Code that read a default
  path from one of them is left with an empty path, so a missing option fails loudly instead of
  reaching for a CDN. With `jspdf` (default `true`), jsPDF's `output('pdfobjectnewwindow')` branch
  becomes a `throw`.
- `check` (default `true`): after the bundle is written, reads the whole output folder and fails the
  build if anything is left.
- `allow`, `exclude`: as in the CLI.

The plugin does not read the config file; pass `allow` and `exclude` to it directly.

## API

```js
import {
  scanPath,
  findRemoteCode,
  stripRemoteCode,
  checkManifest,
  checkManifestFiles,
  detectObfuscation,
  locateUserDataRisks,
} from 'mv3-remote-code-check';

const { files, findings, warnings } = scanPath('dist'); // or a .zip / .crx
// findings: [{ file, line, column, match, rule, package?, hint? }]
// warnings: the same shape, rule 'dynamic-code', 'missing-file', 'case-mismatch', 'backslash-path'
// 'obfuscated-code', 'insecure-request', 'data-in-url' or 'unused-permission'

// where the package can send data: { requests, unresolved, loads, sdks, hosts }
const { dataReport } = scanPath('dist', { dataReport: true });

// only the manifest's file references, given every file name of the package
checkManifestFiles(manifestText, 'manifest.json', names); // [{ match, rule, detail, line?, column? }]

// the signs of obfuscation in one script, or undefined
detectObfuscation(scriptText); // { match, index, line, column, reasons: ['63 names like _0x5da8dd', …] }

// requests over plain HTTP and data in addresses, in a script or a page
locateUserDataRisks(scriptText, 'script'); // [{ match, rule, index, line, column, detail }]
```

## Limits

The check reads text and cannot see an address that is only assembled at run time from separate
pieces (apart from the script-tag case above). It also does not decide whether code you load from your
own server counts as remote code. Read the
[Chrome Web Store policy](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements)
for those cases.

The npm package of a finding is left out when the source map is an indexed map (`sections`) or
sits on another host, and the guess from bundler comments can be wrong in a bundle that mixes
modules without marking where each ends (esbuild marks only where each starts).

## License

MIT
