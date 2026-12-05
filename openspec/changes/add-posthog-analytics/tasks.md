# Tasks

Owner approval of the four open questions in `design.md` comes before task 1.

## 1. Analytics helpers (Rio). Requirements: Gallons are bucketed; Device type comes from width only

- [ ] 1.1 Install `posthog-js` pinned exact; confirm the slim build's import path; run `npm audit`; commit the lockfile. `build(deps): add posthog-js`
- [ ] 1.2 Write failing tests for `bucketGallons` using the boundary fixture and invalid values, then implement it in `src/lib/analytics.ts`. `feat(analytics): add gallons bucketing`
- [ ] 1.3 Write failing tests for `getDeviceType` at 0, 767, 768, 1023 and 1024, then implement it. `feat(analytics): add width-based device type`

## 2. Tracking wrapper (Rio, Caden). Requirements: Cookieless analytics client; Analytics never blocks or breaks the calculator; Page views carry the path only; Calculator events

- [ ] 2.1 Write failing tests for `stripUrl` and `before_send` (query and fragment removed, unknown events and keys dropped), then implement them. `feat(analytics): strip URLs and enforce the event allowlist`
- [ ] 2.2 Write failing tests that `trackEvent` keeps only allowlisted props, queues before init up to 20, and never throws; then implement it. `feat(analytics): add typed trackEvent wrapper`
- [ ] 2.3 Add `AnalyticsProvider` that loads the slim SDK after idle with the cookieless config, and does nothing without a key; test the no-key path. `feat(analytics): load PostHog after idle`

## 3. Wire events (Rio). Requirement: Calculator events

- [ ] 3.1 Send `calculator_loaded` and `truck_selected` (skipping a URL-restored truck), with tests that mock `trackEvent`. `feat(analytics): track load and truck selection`
- [ ] 3.2 Send debounced `calculation_completed` and `risk_alert_shown`, with tests for typing a distance and a repeated result. `feat(analytics): track settled results and low-fuel warnings`
- [ ] 3.3 Send `share_clicked` and `station_finder_used`, with keyboard activation tests. `feat(analytics): track share and gas station finder`
- [ ] 3.4 Add a Playwright test that loads the calculator, completes a calculation, and asserts no PostHog cookie or storage key exists and that the calculator still works when `/ingest` is blocked. `test(e2e): cover analytics privacy and failure`

## 4. Swap provider and proxy (Caden). Requirements: Cookieless analytics client; Analytics never blocks or breaks the calculator

- [ ] 4.1 Replace `<Analytics />` with `AnalyticsProvider` in `layout.tsx`, remove `@vercel/analytics`, and update the CSP comment in `next.config.ts`. `refactor(analytics): replace Vercel Analytics with PostHog`
- [ ] 4.2 Add the `/ingest` rewrites; in a preview, confirm events arrive and that two networks show as two visitors. `feat(analytics): proxy PostHog through /ingest`

## 5. Privacy policy and checks. Requirement: Privacy Policy names PostHog

- [ ] 5.1 Update section 3 of `/privacy` and its "Last updated" date; Dex pass on the page; update the Playwright privacy check if one exists. `docs(privacy): describe PostHog analytics`
- [ ] 5.2 Run Lighthouse mobile on a preview before and after and record LCP, INP and CLS in the PR.
- [ ] 5.3 Run `npx vitest run`, `npx eslint .` and `npm run test:e2e`; run `/code-review` and `/security-review` (Vesper).
- [ ] 5.4 Open the PR: what changed, why, how to test, what was validated and how, and changes outside the diff (PostHog project with cookieless tracking on, `NEXT_PUBLIC_POSTHOG_KEY` in Vercel Production and Preview).
