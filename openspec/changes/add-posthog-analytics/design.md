# Design: PostHog analytics in cookieless mode

## Context

`src/app/layout.tsx` renders `<Analytics />` from `@vercel/analytics`, which records page
views only. Nothing calls `track()`. The service worker (`public/sw.js`) ignores non-GET
and cross-origin requests, so it never touches analytics traffic. There is no
Content-Security-Policy header today; `next.config.ts` has a comment listing Vercel's
sources for when one is added.

The Privacy Policy promises no cookies, no sessionStorage and no fingerprinting, and
describes Vercel Web Analytics in section 3.

## Goals and non-goals

- Goal: answer #20's questions with events that carry no personal data.
- Goal: keep the calculator's speed, offline behavior and privacy promises unchanged.
- Non-goal: replay, surveys, flags, experiments, exception tracking, user identity.

## Decisions

### 1. PostHog, cookieless "always"

`posthog.init(key, { api_host: "/ingest", ui_host: "https://us.posthog.com",
cookieless_mode: "always", person_profiles: "never", autocapture: false,
capture_pageview: "history_change", capture_pageleave: false,
disable_session_recording: true, disable_surveys: true, capture_exceptions: false,
before_send })`.

In "always" mode PostHog stores nothing in the browser and builds a daily-salted hash of
team, IP, user agent and hostname on its servers to count visitors (PostHog, *Cookieless
tracking*, read 2026-12-05). The project's "Enable cookieless tracking" setting must be on.

Alternatives: Vercel custom events need Pro and allow 2 properties per event; Plausible
is paid. PostHog was chosen for Receipts on Dec 3 for similar reasons.

### 2. Thin wrapper in `src/lib/analytics.ts`

- `bucketGallons(n): GallonsBucket | null` and `getDeviceType(width): DeviceType` are pure
  functions with no browser APIs, so they are unit tested directly.
- `trackEvent<E extends EventName>(name: E, props: EventProps[E])` is typed per event,
  picks only the allowlisted keys, and swallows every error.
- `stripUrl(url): string` drops query and fragment; `before_send` applies it to every
  URL property and drops any event whose name is not in the allowlist or a `$pageview`.

Components import only `trackEvent`, never `posthog-js`, so the SDK stays in one chunk.

### 3. Lazy, idle loading

A client component `AnalyticsProvider` replaces `<Analytics />` in `layout.tsx`. After
`requestIdleCallback` (falling back to `setTimeout(…, 2000)`), it dynamically imports the
slim build (`posthog-js/dist/module.slim`, exact path confirmed in task 1.1) and calls
`init`. Calls to `trackEvent` before init are queued in memory, capped at 20, and flushed
once; nothing is written to storage. With no key, the import never runs.

### 4. Event wiring in `page.tsx`

- `calculator_loaded`: once on mount.
- `truck_selected`: when `truck` changes after mount, skipping the value read from the URL.
- `calculation_completed` and `risk_alert_shown`: from one effect keyed on a stable
  result key (truck id, bucket, at-risk flag, has gas price), debounced 1 second, and
  sent only when the key differs from the last one sent.
- `share_clicked`: in `copyLink`, `clipboard` on success, `fallback` in the catch.
- `station_finder_used`: `onClick` on the existing maps link, with the current `mapsApp`.

### 5. Reverse proxy

`next.config.ts` rewrites `/ingest/static/:path*` to `https://us-assets.i.posthog.com/static/:path*`
and `/ingest/:path*` to `https://us.i.posthog.com/:path*`, and sets
`skipTrailingSlashRedirect: true`, as PostHog's Next.js proxy guide describes.
Risk: the cookieless hash needs the visitor's IP. Task 4.2 checks in a preview that
PostHog's live events show distinct visitors from two networks. If they collapse to one,
drop the proxy and call `us.i.posthog.com` directly.

## Core Web Vitals

The SDK loads after idle, so LCP and CLS do not change. The slim build is about 57 KB
gzipped (posthog-js 1.457.11, measured); removing `@vercel/analytics` saves about 2 KB.
INP: `trackEvent` does no work beyond queueing a call. Task 5.2 compares Lighthouse
mobile scores on a preview before and after; LCP stays at or under 2.5 s, INP at or under
200 ms and CLS at or under 0.1.

## Service worker and offline

No change to `public/sw.js` and no cache version bump. The SDK chunk lives under
`/_next/static/` and is cached on first fetch like any other chunk. Event POSTs are
non-GET, so the worker ignores them. Offline, the requests fail and the events are lost;
that is accepted, since storing them would need browser storage. The offline page is
unchanged.

## Fallbacks for external calls

| Failure | Result |
|---|---|
| Key missing | No SDK load, no requests |
| SDK chunk fails | `trackEvent` keeps queueing up to 20 calls, then drops; calculator unaffected |
| `/ingest` fails or is blocked | PostHog's in-memory retry, then drop |
| PostHog outage | Same as above |

## Accessibility

No new UI. Event handlers are added to existing controls without changing their roles,
labels or focus order. The privacy page change is text inside existing sections; Dex
checks headings and link names.

## Threat model (Vesper reviews)

- **Data out:** only allowlisted enums, booleans, truck ids and bucketed gallons. URL
  query strings are stripped, so shared calculations never leave the browser.
- **Key exposure:** `NEXT_PUBLIC_POSTHOG_KEY` is a public ingestion key; it can only send
  events. Anyone could send junk events with it; acceptable for product analytics.
- **Supply chain:** `posthog-js` is pinned exact, the lockfile is committed and
  `npm audit` runs. The proxy only forwards to PostHog's hosts.
- **Event injection:** `before_send` drops unknown event names and keys.

## Open questions for the owner

1. Approve `posthog-js` as a dependency.
2. Replace Vercel Analytics (proposed) or keep it for page views.
3. Keep the `/ingest` proxy (proposed) or call PostHog directly.
4. US region (proposed) or EU.
