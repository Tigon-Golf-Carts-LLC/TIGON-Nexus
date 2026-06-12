---
name: reviews-local-reputation
description: Phase 8.8 Reviews & Local Reputation (Google Business Profile) — approval gate, alert dedupe, generator parity invariants.
---

# Reviews & Local Reputation (GBP, `/reviews`)

Seeded/deterministic Google Business Profile layer. Tables in `lib/db/src/schema/reviews.ts`:
`gbpLocationsTable`, `gbpLocationDailyTable`, `gbpReviewsTable`, `gbpReviewResponsesTable` + `reviewResponseStatusEnum` (none/draft/approved/posted).

## Human-approval gate (the core invariant)
AI-drafted review responses must **NEVER auto-post**.
- `draftResponse()` only writes a `draft` row (review `responseStatus='draft'`); it never posts.
- `approveAndPostResponse()` hard-gates: if no existing response row exists it throws `ResponseGateError` (→ HTTP 409). Only an explicit approve transitions draft→approved→posted (simulated) and sets review `responseStatus='posted'`.
**Why:** the product promise is human-in-the-loop reputation management; auto-posting AI text to a customer's public Google profile is unacceptable. Any refactor that lets approve create-its-own-draft, or that posts inside `draftResponse`, breaks the contract.

## Negative-review alerts
In `runReviewsIngestion()`, reviews with `rating <= 3` raise an alert via the shared Alerting system.
- Alert type: `negative_review` (added to `alertTypeEnum` in `alerts.ts`).
- Dedupe key: exactly `negative_review:${reviewId}` (one alert per review, ever).
- Severity: `high` if stars ≤ 1, else `medium`.

## Generator parity (byte-identical invariant)
`artifacts/api-server/src/lib/reviewsService.ts` and `scripts/src/seedPhase88.ts` share a generator block (hashString, mulberry32, dayNumber, dowFactor, locationForSite, localDailyForDay, reviewsForSiteDay, ratingForR + CITIES/STREETS/AUTHORS/TEXT_* arrays) that must stay **byte-identical** so the live service and the seed produce the same deterministic data. Verify after any edit with a normalized diff of the two function blocks (collapse whitespace, strip `export `/comments). Cosmetic drift (comments, trailing commas, line-wrapping) does not change output but violates the convention — keep them aligned.
**Why:** the seed backfills history and the cron/service appends to it; divergent generators would produce inconsistent rows at the seam.

## Gotchas
- Seed scripts run via `tsx` (no typecheck), so a seed file can ship a type error that only surfaces under `pnpm --filter @workspace/scripts run typecheck`. Run that explicitly — `pnpm run seed:phaseNN` at the repo root fails (`Missing script`); use `pnpm --filter @workspace/scripts run seed:phaseNN`.
- No `SiGooglemybusiness` exists in `react-icons/si`; use `SiGooglemaps` for the GBP connector icon.
- DB push for new schema can be blocked by an unrelated interactive Drizzle prompt (e.g. a pre-existing unique-index rename); apply purely-additive DDL directly via `psql` when that happens.
