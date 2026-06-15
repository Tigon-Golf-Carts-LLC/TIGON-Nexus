// Central gate for the seeded/simulated metric generators (SERP, technical SEO,
// AI visibility, paid channels, reviews, uptime, attribution). These produce
// deterministic *fake* numbers that are useful for demos but must never be
// written against a customer's real domains.
//
// Real ingestion (Cloudflare/GSC discovery, GSC Search Analytics) is always on
// and is NOT gated by this flag — only the fabricated generators are.
//
// Default: OFF. Set ENABLE_SIMULATED_DATA=true to re-enable the demo generators.
export function simulatedDataEnabled(): boolean {
  return process.env.ENABLE_SIMULATED_DATA === "true";
}

// Standard payload returned by manual "Run" endpoints when a caller tries to
// trigger a simulated generator while simulated data is disabled.
export const SIMULATED_DISABLED_MESSAGE =
  "Simulated data generation is disabled on this deployment. This panel is powered by a seeded demo generator, not a live integration, so it cannot be run against your real domains.";
