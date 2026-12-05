# Add PostHog product analytics in cookieless mode

Addresses: https://github.com/shaunczubkowski/fill-right/issues/20

## Why

FillRight counts page views and nothing else, so there is no way to see which trucks
renters pick, how often they reach a result, how often the low-fuel warning shows, or
whether anyone shares a calculation or opens the gas station finder.

The archived plan for #20 (`docs/plans/issue-20-analytics.md`) chose Vercel custom
events. That no longer works: Vercel's Hobby plan does not include custom events, and on
Pro each event carries at most 2 properties (Vercel, *Web Analytics limits and pricing*,
read 2026-12-05). PostHog's free tier includes 1,000,000 events a month, funnels and one
year of retention, with no card (PostHog, *Pricing*, read 2026-12-05). Its cookieless
mode keeps the existing promise of no cookies and no consent banner.

## What changes

- Add `posthog-js`, loaded after the page is idle, with `cookieless_mode: "always"`,
  autocapture, session replay and surveys off.
- Track six events from #20 with an allowlisted set of non-personal properties.
- Send page views with the path only; the query string (a shared calculation) is dropped.
- Proxy PostHog through `/ingest` on our own domain.
- Update the Privacy Policy to name PostHog and list what is sent.
- Remove `@vercel/analytics` so there is one analytics provider (owner decision 2).

## Needs the owner's approval before work starts

1. **New dependency:** `posthog-js` (about 57 KB gzipped for the slim build, measured on
   1.457.11), loaded lazily.
2. **Replace Vercel Analytics** rather than run both, so the privacy page names one
   third party.
3. **Reverse proxy** at `/ingest` so ad blockers drop fewer events. It changes
   `next.config.ts`.
4. **Data region:** US (`us.i.posthog.com`) unless you prefer EU.

## Out of scope

- Session replay, surveys, feature flags, experiments and exception tracking.
- Identifying users or building person profiles.
- A geolocation-based station finder. #20 asks for a geolocation consent rate, but the
  finder is a plain maps link today, so `station_finder_used` records which maps app was
  opened instead.
- Dashboards beyond PostHog's defaults.

## Impact

- **Renters:** no visible change. No Safety Buffer, Fee Threshold or gallons figure moves.
- **ADRs:** touches neither 0001 nor 0002.
- **Security:** a new third-party service and dependency; events carry no personal data,
  and the PostHog project key is public by design. Needs `/security-review` (Vesper).
- **Privacy:** data now goes to PostHog instead of Vercel; the policy page changes.
- **Agents:** Caden (integration, proxy, performance), Rio (client wiring), Vesper
  (dependency and data review), Dex (privacy page pass).
- **Validation rows:** behavior (`npx vitest run` + `/code-review`), attack surface
  (`/security-review`), UI markup (Dex, privacy page), config (exercise the env var,
  proxy and PostHog project settings in a preview).
- **Outside the diff:** a free PostHog project with cookieless tracking turned on, and
  `NEXT_PUBLIC_POSTHOG_KEY` set in Vercel (Production and Preview).

## Rollback

Unset `NEXT_PUBLIC_POSTHOG_KEY` and redeploy: analytics becomes a no-op and nothing else
changes. For a full rollback, revert the PR, which restores `<Analytics />`.
