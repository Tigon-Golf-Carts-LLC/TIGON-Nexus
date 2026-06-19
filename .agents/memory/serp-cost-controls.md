---
name: SERP/external-API spend controls
description: Convention for confirming and recording paid external-API spend (DataForSEO SERP and similar metered calls).
---

# Confirm-before-spend + actual-cost ledger

Any feature that triggers metered external-API spend (e.g. DataForSEO SERP) must:

1. **Confirm before spending.** A manual run, or enabling/changing a recurring schedule, must show an explicit cost estimate the user confirms first. Turning a schedule *off* costs nothing and should apply immediately without a dialog.
2. **Record actuals, not just estimates.** Read the authoritative per-call cost from the API response and persist one ledger row per executed run (mirrors the `ai_runs` pattern). Estimates are derived from config (cadence × keyword count × per-query rate); actuals come from the ledger.
3. **Report both.** Cost reports surface estimated recurring cost and actual spend per domain plus portfolio totals.

**Why:** The user pays per task and wants no surprise spend; estimates alone are not trustworthy for billing.

**How to apply:** Simulated/zero-query runs must not write ledger rows (no fake spend). Portfolio totals are built from active tracked domains; runs whose asset was deleted (null websiteId) are intentionally excluded from totals — revisit if lifetime spend reporting is needed.
