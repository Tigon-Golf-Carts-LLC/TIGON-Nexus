---
name: Reviewed & Fixed check-off
description: How the "Reviewed & Fixed" auditable check-off works across Underperforming Assets and AI Insights
---

# Reviewed & Fixed check-off

A team member can mark items "Reviewed & Fixed", recording WHO (reviewer email snapshot) and WHEN (date). Two surfaces:

1. **Underperforming Assets** (Digital Assets page) — per-domain toggle. Backed by the `asset_reviews` table: one current review per website (`website_id` UNIQUE + FK cascade), `reviewedBy`, `reviewedAt`. Toggle = upsert (`onConflictDoUpdate`) on check / DELETE on uncheck. Bulk "Mark all reviewed" only targets sites not already reviewed. UI reads real rows, never fabricates.
2. **AI Insights** (Dashboard + Website Detail) — `ai_insights.reviewedBy` (text, nullable) is set whenever an insight transitions to `done` (both single PATCH and bulk). Done cards show "Reviewed & fixed by X · date". "Mark all reviewed" → `POST /ai/insights/mark-all-reviewed` marks all `status=new` rows in scope to `done` with reviewer snapshot + metric snapshot.

**Rules / gotchas:**
- Reviewer is always `req.userEmail` server-side — never trusted from the client body.
- `mark-all-reviewed` scope: `site` requires `websiteId`; `portfolio` targets only rows with `scope=portfolio` AND `websiteId IS NULL`.
- All new mutation routes validate with `safeParse` → 400 on bad body (NOT 500). Match this; the codebase convention is safeParse for client-input validation.
- All review mutations write a best-effort `writeAuditLog` (asset routes use entityType `data_source`; AI bulk uses `ai_insight`). The audit `summary` field carries the human text; there is no `detail` field.
- Frontend invalidation after AI mark-all uses the **prefix** key `getListAiInsightsQueryKey()` (no params) so every status/scope tab refreshes, not just the active filter.
- New file needs an api-server workflow restart to register — dev server did not always hot-pick up a brand-new route file (saw 404 until restart, then 401).
