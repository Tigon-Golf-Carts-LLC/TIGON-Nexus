# Mobile layout audit — TIGON Nexus Command Center

Scope: every route in `src/App.tsx` and every `src/pages/*.tsx`. Targets: phone 360/390px, tablet 768px, desktop 1280px.
**Validation method:** code review and unit tests, plus the partial browser verification below. Desktop styling (>= 640/768px) is kept the same through `sm:`/`md:` overrides.

## Browser verification (expanded route and viewport pass)
- Environment: development preview, using the same development-only Clerk test identity. No production site/account/data was used. One session expired during the 1280px sweep and redirected a Dashboard navigation to `/`; the same test identity was refreshed in the existing browser context, and the desktop pass resumed. No role was elevated.
- At **390×844**, every protected page path in the route table below was opened, including the observed dynamic routes `/ai-search/220`, `/websites/affordablegolfcartservice`, and `/websites/affordablegolfcartservice/competitors`, plus `/oauth/authorize`. No probed route had document-level horizontal overflow (`clientWidth` and `scrollWidth` matched; the 390px viewport’s document client width was commonly 375px because of the scrollbar). `/sign-in` was attempted while authenticated and Clerk redirected to `/dashboard`; the sign-in form itself was not exercised. The not-found fallback was not tested.
- Representative routes at **360×800**: `/dashboard`, `/assets`, and `/nexus/console`. Dashboard and Assets document widths remained contained; Assets’ two table scrollers were 269px wide with 936/937px of table content. NEXUS orb, voice buttons, status, text, and footer fit; no voice control was activated.
- Representative routes at **768×1024**: `/dashboard`, `/assets`, and `/nexus/console`. No document-level horizontal overflow was observed. Assets’ table scrollers were 397px wide with 903/906px of content. NEXUS Listen/Speak controls fit within the viewport.
- Representative routes at **1280×900**: `/dashboard`, `/assets`, and `/nexus/console`. No document-level horizontal overflow. On Dashboard the 1009px main column contained the AI panel and cards; the NEXUS dock was at x=1091–1189 and Notifications at x=1205–1241, with no overlap. Assets tables were contained in their scrollers (893px viewport / 903 and 906px content). NEXUS remained in Standby/idle.
- **Focused post-fix recheck (only the four requested locations; no route sweep):**
  - `/dashboard` at 360×800: AI insight text wraps within its card; the first card spans x=37–308 and its stacked Mark Done/Snooze/Dismiss action column spans x=54–291. The document remains 345/345. No card action was clicked.
  - `/websites/affordablegolfcartservice` at 390×844: the AI insight paragraph is 229px wide with matching scroll width; its 299px card has matching client/scroll widths, and its action group is within x=54–321. Top Queries now sits in a 301px contained horizontal scroller with 778px content. Scrolling to `scrollLeft=477` exposes the right-side Clicks/Imp/CTR/Pos/Trend columns while the main/document remain 375/375.
  - `/websites/affordablegolfcartservice/competitors` at 390×844: Priority Keywords is contained in a card spanning x=12–363; Export is x=37–159 and Search/Keyword A–Z are x=37–338. The main/document remain 375/375. Keyword names truncate within their rows; no section overhang is visible. Scan now was disabled and untouched.
  - `/attribution` at 390×844: the filter/action row wraps within x=36–339; Last 30 days is x=36–196, All platforms x=36–180, and disabled Export x=188–294. The main/document remain 375/375. No filter or export action was performed.
- **Verified contained navigation/data controls:** Assets’ wide tables are internally scrollable. On `/technical` at 390×844 the 301px table wrapper scrolls to its 1,154px right edge (`scrollLeft=853`) while document width remains 375/375; Detail/Crawled columns become reachable. On `/alerts`, scrolling the 299px wrapper right exposed the Actions column without increasing document width. The Reports tablist scrolls to its final “Call Tracking” tab.
- **Dialogs/filters:** at 390×844, Alert Preferences severity dropdown opened and closed with Escape without a selection; Change Log “Add annotation” dialog fit and closed with Escape without submission. No table action, alert acknowledgement/resolution, filter mutation, export, or annotation was performed.
- **Role/data boundaries:** `/nexus/openclaw` explicitly reported admin restriction; Skills was read-only; UTM fields were disabled for this non-admin identity. `/settings/ai-usage` returned “Failed to load usage data” with HTTP 403, Audit stayed Loading with HTTP 403, and Users showed a blank data row with HTTP 403. These pages’ shell/layouts were visited, but privileged content was not verified; no role change was attempted.
- No microphone, voice action, paid analysis/scan, OpenClaw action, or data mutation was triggered. These were layout-only checks.
- Post-fix screenshots for the focused recheck: Dashboard 360×800 `c6aw5g` / `cdkb96`; WebsiteDetail AI card 390×844 `h29mqz`, Top Queries left/right scroll positions `ip8o41` / `5ek3qw`; Share of Voice Priority Keywords `uro62p` / `qkvbr0`; Attribution 390×844 `lxruqa` / `85h2h6`. Earlier pre-fix failure captures are retained in the prior audit history.

## Shared changes (apply to every AppLayout route)
- `components/layout/AppLayout.tsx`: uses `100dvh`. The header is sticky and respects safe areas, with a 40px menu trigger and a mobile brand label. `main` gets `min-w-0`, so wide children scroll inside the page container instead of stretching the shell. The off-canvas sidebar now closes after navigation (`CloseMobileNavOnRoute`). Padding is tighter on phones and leaves room for the bottom safe area. Overflow is not hidden; the content region uses `overflow-auto`.
- `components/nexus/NexusDock.tsx`: this is the dock header entry and keeps its existing scope (hidden on `/nexus*`). It has a 40px touch target, and its label hides below 400px.
- `components/ui/table.tsx`: the wrapper has `data-table-scroll` and is a contained `overflow-x-auto` region. On phones, CSS gives the table `min-width: 640px` and `nowrap` cells, so action columns stay reachable by scrolling instead of being cut off.
- `components/ui/dialog.tsx`, `alert-dialog.tsx`: width is `100vw - 1.5rem`, max height is `100dvh - 2rem`, and content scrolls inside. Padding is p-4 on phones. The Dialog close target is 40px on phones.
- `components/ui/input.tsx`, `select.tsx`: 40px tall and 16px text on phones (prevents iOS focus zoom). Desktop is unchanged (h-9, 14px).
- `components/ui/button.tsx`: icon buttons are 40px on phones.
- `components/ui/tabs.tsx`: TabsList scrolls horizontally and no longer overflows.
- `index.css`: explicit mobile rules (<768px) for 16px fields in pages and dialogs, h1 scaling, table min-width, shrinkable Recharts containers, 40px button min-height, wrapping dialog footers, and NEXUS composer safe-area margin.
- `index.html`: `viewport-fit=cover`, so `env(safe-area-inset-*)` works.
- Page-wide codemod across `pages/*.tsx`:
  - `flex items-center justify-between` header and action rows now wrap (`flex-wrap gap-y-2`).
  - Unprefixed `grid-cols-2/3/4` card grids become single or two columns on phones.
  - Fixed-width filter controls (`w-[140–399px]`) become `w-full sm:w-[...]`.

## NEXUS
- `/nexus`, `/nexus/openclaw` (`NexusOpenClaw` + `Nexus`): the header and engine buttons wrap and fill the width with 40px targets. Content gets bottom safe-area padding. On phones the iframe height accounts for the taller wrapped header. The existing `Nexus.tsx` grid already stacks below `lg`.
- `/nexus/console` (`NexusConsole`): the orb scales to 80% below 400px, and the footer wraps with safe-area padding.
- `components/nexus/NexusChat.tsx` composer: textarea is 16px on phones, the send button is 44px and `shrink-0`, and the `.nx-composer` safe-area margin sits above the keyboard and home indicator.
- The speech engine, VoiceConsole logic and voice diagnostics were not changed.

## Routes checked in code
| Route | Page | Coverage |
|---|---|---|
| `/` | Home (signed out) / redirect | Standalone. Not modified; already uses responsive classes |
| `/sign-in/*` | SignInPage (App.tsx) | Already `max-w-full`, `min-h-[100dvh]`, px-4. Clerk owns its form |
| `/oauth/authorize` | OAuthConsent | Standalone; header wrap codemod where it applies |
| `/nexus/openclaw`, `/nexus` | NexusOpenClaw, Nexus | Route-specific fixes (above) |
| `/nexus/console` | NexusConsole | Route-specific fixes (above) |
| `/dashboard` | Dashboard | Shared, codemod |
| `/assets` | DigitalAssets | Shared, codemod |
| `/discoveries` | Discoveries | Shared, codemod |
| `/changelog` | ChangeLog | Shared, codemod |
| `/technical` | TechnicalIssues | Shared, codemod |
| `/ai-search/:id` | AiSearchDetail | Shared, codemod |
| `/ai-search` | AiSearch | Shared, codemod |
| `/paid` | PaidChannels | Shared, codemod, chart min-width |
| `/reviews` | LocalReputation | Shared, codemod |
| `/archive` | DataArchive | Shared, codemod (7-col calendar kept intentionally) |
| `/search-surfaces` | SearchSurfaces | Shared, codemod |
| `/competitors` | GlobalCompetitors | Shared, codemod |
| `/websites/:id/competitors` | ShareOfVoice | Shared, codemod |
| `/websites/:id` | WebsiteDetail | Shared, codemod, charts |
| `/connections` | Connections | Shared, codemod |
| `/publisher` | Publisher | Shared, codemod |
| `/attribution` | Attribution | Shared, codemod |
| `/alerts` | Alerts | Shared, codemod |
| `/geo` | GeoTool | Shared, codemod |
| `/skills` | Skills | Shared, codemod |
| `/reports` | Reports | Shared, codemod |
| `/digest` | Digest | Shared, codemod |
| `/results` | Results | Shared, codemod |
| `/replit-projects` | ReplitProjects | Shared, codemod |
| `/settings/connect-claude` | ConnectClaude | Shared |
| `/settings/twilio` | TwilioSetup | Shared |
| `/settings/platform-credentials` | PlatformCredentials | Shared |
| `/settings/users` | Users (admin actions) | Shared; table actions reachable through contained scroll |
| `/settings/sync` | SyncStatus | Shared |
| `/settings/utm` | UtmSettings (admin) | Shared |
| `/settings/ai-usage` | AiUsage (admin) | Shared, charts |
| `/settings/audit` | AuditLog (admin) | Shared, table scroll |
| `/settings/nexus` | NexusVoiceSettings | Shared; voice behavior untouched |
| `/settings/alerts` | AlertPreferences | Shared |
| fallback | not-found | Not modified |

## Remaining boundaries
- The focused follow-up tested only the four requested locations; it did not repeat the route sweep. These four intrinsic-width issues now pass the rendered checks recorded above.
- The earlier protected-route 390px sweep and representative 360/768/1280px checks were browser/desktop-emulation coverage only; no physical-device, touch ergonomics, keyboard-only, or screen-reader pass was performed.
- The signed-in `/sign-in` route redirected to Dashboard, so the Clerk sign-in form was not tested; the not-found fallback was also not tested. The content behind admin-only routes and HTTP 403 endpoints remains unverified.
- Wide tables generally use horizontal scroll rather than card layouts. Assets, Technical Issues, Alerts, and the WebsiteDetail Top Queries table have contained scrolling; Dashboard table/action behavior outside the requested locations was not rechecked in this follow-up.
- No microphone, paid action, OpenClaw command, data mutation, or production identity/data was used.
- Small `grid-cols-2/3` stat rows inside cards (for example `gap-2 text-center`) and the 7-column archive calendar were left dense on purpose.
- The Clerk sign-in form internals and the OpenClaw iframe content are third-party UI.
- The 40px phone button min-height is a CSS rule and may make some compact inline buttons taller on phones.
- Shared primitives are covered by regression tests (`src/__tests__/responsive-primitives.test.tsx`). Individual pages are not.
