# AI — Insights, Digest, Results, Usage

- **AI Insights** — Anthropic Claude-powered insights panel on Dashboard (portfolio) and Website Detail (site): categorized insights (working/declining/gap/quick_win/trend), action plans, interactive status (Done/Snoozed/Dismissed). Marking an insight Done records the reviewer (`ai_insights.reviewedBy` = `req.userEmail`); done cards show "Reviewed & fixed by X · date". A "Mark all reviewed" button (`POST /ai/insights/mark-all-reviewed`) bulk-completes all `new` insights in scope (site requires `websiteId`; portfolio = scope=portfolio AND websiteId IS NULL) with reviewer + metric snapshot. See `.agents/memory/reviewed-fixed-checkoff.md`.
- **Weekly Digest** (`/digest`) — AI-curated top-10 actions, auto-generated every Monday 08:00 UTC via cron
- **AI Results** (`/results`) — tracks metric improvement after insights are marked Done (baseline snapshot vs. current)
- **AI Usage** (`/settings/ai-usage`, admin) — token/cost accounting per Claude run
