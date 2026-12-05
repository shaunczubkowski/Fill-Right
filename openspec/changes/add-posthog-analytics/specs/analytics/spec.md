## ADDED Requirements

### Requirement: Cookieless analytics client

The app SHALL send analytics to PostHog with `cookieless_mode` set to `"always"`, and
SHALL NOT write any cookie, `localStorage` or `sessionStorage` entry for analytics. The
client MUST run with autocapture, session replay, surveys, heatmaps and exception
autocapture turned off, and MUST NOT call `identify`, `alias` or `group`. When
`NEXT_PUBLIC_POSTHOG_KEY` is empty or unset, analytics SHALL be a no-op and SHALL NOT
load the PostHog SDK.

What is collected: the events and properties in the next requirements, plus page path.
Why: to learn which trucks and flows renters use, for product decisions on #20.
Where it is sent: PostHog Cloud (US region), through the `/ingest` proxy on our domain.

#### Scenario: No browser storage is written
- **GIVEN** a first-time visitor with empty cookies and storage
- **WHEN** the calculator loads and a result is shown
- **THEN** `document.cookie` has no PostHog cookie
- **AND** `localStorage` and `sessionStorage` contain no key starting with `ph_` or `__ph`

#### Scenario: Missing project key disables analytics
- **GIVEN** a build where `NEXT_PUBLIC_POSTHOG_KEY` is empty
- **WHEN** the calculator loads
- **THEN** no request is made to `/ingest`
- **AND** the PostHog SDK chunk is not fetched

#### Scenario: Session replay and surveys stay off
- **GIVEN** the PostHog project has session replay enabled in its settings
- **WHEN** the calculator loads
- **THEN** no session recording request is made

### Requirement: Analytics never blocks or breaks the calculator

Analytics SHALL load only after the page is idle, and every tracking call MUST swallow its
own errors. A failure to load or send MUST NOT change what the calculator shows.

#### Scenario: SDK fails to load
- **GIVEN** the request for the PostHog SDK chunk fails
- **WHEN** the renter selects a truck and enters fuel levels
- **THEN** the recommended gallons appear exactly as they would without analytics
- **AND** no error is shown to the renter

#### Scenario: Tracking call throws
- **GIVEN** the PostHog `capture` function throws
- **WHEN** `trackEvent` is called
- **THEN** `trackEvent` returns without throwing

#### Scenario: Offline
- **GIVEN** the app is installed and the device is offline
- **WHEN** the renter opens the app from the home screen and completes a calculation
- **THEN** the calculator works from the service worker cache as it does today
- **AND** events from that visit are dropped, not stored for later

### Requirement: Page views carry the path only

A page view SHALL send the path only. The query string, which can hold a shared
calculation, and the URL fragment MUST be removed from `$current_url`, `$pathname`,
`$referrer` and any other URL property before the event leaves the browser.

#### Scenario: Shared calculation link
- **GIVEN** a renter opens `/?truck=uhaul-15&pickup=1&current=0.5`
- **WHEN** the page view is sent
- **THEN** its URL properties read `https://www.getfillright.com/` with no query string

#### Scenario: URL with only a fragment
- **GIVEN** a renter opens `/#main-content`
- **WHEN** the page view is sent
- **THEN** its URL properties contain no `#`

### Requirement: Calculator events

The app SHALL send these events, with exactly these properties and no others:

| Event | Properties |
|---|---|
| `calculator_loaded` | `deviceType`: `mobile`, `tablet` or `desktop` |
| `truck_selected` | `truckId`, `company`, `tankCapacity` |
| `calculation_completed` | `gallonsBucket`, `isAtRisk`, `hasGasPrice`, `company` |
| `risk_alert_shown` | `company`, `truckId` |
| `share_clicked` | `method`: `clipboard` or `fallback` |
| `station_finder_used` | `mapsApp`: `google` or `apple` |

An event MUST NOT include a gas price, distance, fuel level, exact gallons, coordinates,
the user agent string or any free text the renter typed. Any property not in the table
SHALL be removed before sending.

#### Scenario: Truck chosen by the renter
- **GIVEN** the calculator has loaded with no truck in the URL
- **WHEN** the renter selects a U-Haul 15' truck
- **THEN** one `truck_selected` event is sent with `truckId`, `company` and `tankCapacity`

#### Scenario: Truck restored from a shared link
- **GIVEN** a renter opens a shared link with `truck=uhaul-15`
- **WHEN** the page loads
- **THEN** no `truck_selected` event is sent for the restored truck

#### Scenario: Result settles
- **GIVEN** a truck is selected and the result shows 4.2 gallons to add
- **WHEN** the inputs do not change for 1 second
- **THEN** one `calculation_completed` event is sent with `gallonsBucket` `3-5`

#### Scenario: Typing a distance does not flood events
- **GIVEN** a truck is selected
- **WHEN** the renter types `125` into the distance field one digit at a time
- **THEN** at most one `calculation_completed` event is sent for the settled result

#### Scenario: Low-fuel warning
- **GIVEN** a result where the tank drops below the Fee Threshold before drop-off
- **WHEN** the warning is shown and the result settles
- **THEN** one `risk_alert_shown` event is sent
- **AND** it is not sent again until the result changes

#### Scenario: Share with clipboard denied
- **GIVEN** the clipboard write is rejected
- **WHEN** the renter presses "Share this calculation"
- **THEN** one `share_clicked` event is sent with `method` `fallback`

#### Scenario: Keyboard activation
- **GIVEN** a keyboard-only renter has focus on "Find a nearby gas station"
- **WHEN** they press Enter
- **THEN** one `station_finder_used` event is sent, as for a pointer click

#### Scenario: Screen reader output unchanged
- **GIVEN** a screen reader user completes a calculation
- **WHEN** the result is announced
- **THEN** the announced text is the same as before analytics was added

#### Scenario: Property outside the allowlist
- **GIVEN** a call passes `{ truckId: "uhaul-15", distance: 40 }` to `truck_selected`
- **WHEN** the event is sent
- **THEN** it contains `truckId` and no `distance`

### Requirement: Gallons are bucketed

`gallonsBucket` SHALL be derived from the recommended gallons to add with these half-open
ranges: `[0, 1)` is `0-1`, `[1, 3)` is `1-3`, `[3, 5)` is `3-5`, `[5, 10)` is `5-10`, and
10 or more is `10+`. A value that is negative or not a finite number MUST produce no
bucket, and the event SHALL be skipped. Bucketing never changes the gallons shown to the
renter.

#### Scenario: Boundary fixture
- **GIVEN** recommended gallons of 0, 0.9, 1, 2.9, 3, 4.9, 5, 9.9, 10 and 38
- **WHEN** each is bucketed
- **THEN** the buckets are `0-1`, `0-1`, `1-3`, `1-3`, `3-5`, `3-5`, `5-10`, `5-10`, `10+` and `10+`

#### Scenario: Invalid gallons
- **GIVEN** recommended gallons of -1 or `NaN`
- **WHEN** bucketing runs
- **THEN** no bucket is returned and no `calculation_completed` event is sent

### Requirement: Device type comes from width only

`deviceType` SHALL come from `window.innerWidth` alone: under 768 is `mobile`, 768 to 1023
is `tablet`, and 1024 or more is `desktop`. The user agent MUST NOT be read for it.

#### Scenario: Width boundaries
- **GIVEN** widths of 0, 767, 768, 1023 and 1024
- **WHEN** the device type is computed
- **THEN** the results are `mobile`, `mobile`, `tablet`, `tablet` and `desktop`

#### Scenario: Width unavailable
- **GIVEN** `window` is undefined during server rendering
- **WHEN** the device type is computed
- **THEN** no `calculator_loaded` event is sent from the server

### Requirement: Privacy Policy names PostHog

The Privacy Policy SHALL name PostHog as the analytics provider, list the events and
properties sent, say that no cookies or browser storage are used for analytics, and give
PostHog's privacy policy link. Its "Last updated" date MUST change in the same release.

#### Scenario: Policy matches what is sent
- **GIVEN** the analytics change is deployed
- **WHEN** a reader opens `/privacy`
- **THEN** section 3 names PostHog and lists the six events
- **AND** it no longer describes Vercel Web Analytics as in use

#### Scenario: Policy offline
- **GIVEN** the renter visited `/privacy` before and is now offline
- **WHEN** they open `/privacy`
- **THEN** the cached page with the updated text is shown
