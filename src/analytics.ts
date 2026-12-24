/**
 * Analytics and error-reporting SDKs that send data by themselves. What a bundled library collects
 * counts as collected by the extension ("Purple Argon"), so the data report names them.
 *
 * Each address was read in the SDK's own npm package or documentation. An SDK that keeps its
 * address on its server, or is given one of yours (a proxy, a self-hosted server), is only seen by
 * its npm package, in a source map or a bundler comment.
 */
export interface AnalyticsSdk {
  name: string;
  /** Where it sends, anywhere in a script. Bounded: it runs over every script of the package. */
  hosts: RegExp;
  /** The npm packages it is installed as. */
  packages: RegExp;
}

export const ANALYTICS_SDKS: readonly AnalyticsSdk[] = [
  { name: 'Amplitude', hosts: /\bapi2?(?:\.eu)?\.amplitude\.com\b/g, packages: /^(?:@amplitude\/.+|amplitude-js)$/ },
  {
    name: 'Application Insights',
    hosts: /\b(?:dc\.services\.visualstudio\.com|(?:[\w-]{1,63}\.)?in\.applicationinsights\.azure\.com)\b/g,
    packages: /^@microsoft\/applicationinsights-/,
  },
  { name: 'Bugsnag', hosts: /\b(?:notify|sessions)\.bugsnag(?:\.smartbear)?\.com\b/g, packages: /^@bugsnag\// },
  { name: 'Datadog', hosts: /\bbrowser-intake-[\w.-]{0,63}/g, packages: /^@datadog\/browser-/ },
  { name: 'FullStory', hosts: /\b(?:edge|rs)\.fullstory\.com\b/g, packages: /^@fullstory\// },
  {
    name: 'Google Analytics',
    hosts: /\b(?:(?:www|ssl|region\d)\.google-analytics\.com|www\.googletagmanager\.com|analytics\.google\.com)\b/g,
    packages: /^(?:@firebase\/analytics|react-ga4?)$/,
  },
  { name: 'Heap', hosts: /\b(?:[\w-]{1,63}\.)?heapanalytics\.com\b/g, packages: /^heap-api$/ },
  { name: 'Hotjar', hosts: /\bstatic\.hotjar\.com\b/g, packages: /^@hotjar\/browser$/ },
  {
    name: 'LogRocket',
    hosts: /\b(?:r|i)\.(?:lr-(?:in|in-prod|ingest|intake)|lrkt-in|logr-in|logrocket)\.(?:com|io)\b/g,
    packages: /^logrocket$/,
  },
  { name: 'Microsoft Clarity', hosts: /\b[\w-]{1,63}\.clarity\.ms\b/g, packages: /^@microsoft\/clarity$/ },
  { name: 'Mixpanel', hosts: /\bapi(?:-\w{2})?\.mixpanel\.com\b/g, packages: /^mixpanel-browser$/ },
  { name: 'New Relic', hosts: /\bbam(?:-cell)?\.nr-data\.net\b/g, packages: /^@newrelic\/browser-agent$/ },
  { name: 'OpenReplay', hosts: /\bapi\.openreplay\.com\b/g, packages: /^@openreplay\/tracker$/ },
  { name: 'Plausible', hosts: /\bplausible\.io\b/g, packages: /^(?:plausible-tracker|@plausible-analytics\/tracker)$/ },
  { name: 'PostHog', hosts: /\b(?:(?:us|eu)\.i|app)\.posthog\.com\b/g, packages: /^(?:posthog-js|@posthog\/.+)$/ },
  { name: 'Raygun', hosts: /\bapi\.raygun\.(?:io|com)\b/g, packages: /^raygun4js$/ },
  { name: 'Rollbar', hosts: /\bapi\.rollbar\.com\b/g, packages: /^rollbar$/ },
  { name: 'Segment', hosts: /\b(?:api\.segment\.io|cdn\.segment\.com)\b/g, packages: /^@segment\/analytics-/ },
  { name: 'Sentry', hosts: /\b(?:[\w-]{1,63}\.)?ingest(?:\.\w{2,4})?\.sentry\.io\b/g, packages: /^@sentry\// },
  { name: 'Statsig', hosts: /\b(?:statsigapi\.net|prodregistryv2\.org)\b/g, packages: /^(?:@statsig\/.+|statsig-js)$/ },
  { name: 'TrackJS', hosts: /\b(?:capture|usage)\.trackjs\.com\b/g, packages: /^trackjs$/ },
];
