import cron from "node-cron";
import type { Socket } from "node:net";
import app from "./app";
import { logger } from "./lib/logger";
import { openclawProxy } from "./lib/openclawProxy";
import { runDiscovery } from "./lib/discoveryEngine";
import {
  runGscIngestion,
  runGa4Ingestion,
  runCloudflareIngestion,
} from "./lib/ingestionService";
import { simulatedDataEnabled } from "./lib/featureFlags";
import { generateInsights, generateDigest } from "./lib/aiService";
import { runSerpTracking } from "./lib/serpService";
import { dataForSeoConfigured } from "./lib/dataForSeo";
import { runTechnicalCrawl } from "./lib/technicalSeoService";
import { runAiVisibilityChecks } from "./lib/aiVisibilityService";
import { regenerateAllAttribution } from "./lib/attributionService";
import {
  runPaidIngestion,
  paidChannelsSourceConfigured,
} from "./lib/paidChannelsService";
import { runReviewsIngestion } from "./lib/reviewsService";
import {
  runBackup,
  ensureFreshBackup,
  checkBackupStaleness,
  runScheduledIntegrityCheck,
  getIntegrityCadence,
  shouldRunIntegrityCheckNow,
} from "./lib/backupService";
import {
  runAnomalyDetection,
  runCriticalChecks,
  runUptimeChecks,
} from "./lib/alertService";
import {
  runStaleDataCheck,
  ensureIngestionAlertType,
} from "./lib/ingestionWatchdog";
import { runStartupSchemaDriftCheck } from "./lib/schemaDriftCheck";
import { cleanupGoogleHistory } from "./lib/nexusGoogleHistory";
import { cleanupChatHistory } from "./lib/nexusChatRetention";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const httpServer = app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  const cleanGoogleHistory = () => cleanupGoogleHistory().catch(() => {
    logger.warn("Personal Google retention cleanup failed");
  });
  void cleanGoogleHistory();
  cron.schedule("15 * * * *", cleanGoogleHistory);
  const cleanChats = () => cleanupChatHistory().catch(() => logger.warn("Private chat retention cleanup failed"));
  void cleanChats();
  cron.schedule("25 * * * *", cleanChats);

  // Self-migration: guarantee the ingestion-watchdog alert enum value exists
  // (drizzle push can't add enum values non-interactively, and a missing value
  // would make every watchdog alert insert fail silently in production).
  ensureIngestionAlertType().catch((err) => {
    logger.error({ err }, "Failed to ensure ingestion_stalled alert type");
  });

  // Schema drift check: compare the canonical Drizzle schema against the live
  // database and log loudly if any expected table/column is missing (the exact
  // failure mode that silently broke backup_runs / integrity_check_runs).
  runStartupSchemaDriftCheck().catch((err) => {
    logger.error({ err }, "Startup schema drift check failed to run");
  });

  // Auto-discovery engine: re-scan connected accounts for newly added
  // properties every 6 hours. Failures are isolated per connection so the
  // schedule keeps running across the whole portfolio.
  cron.schedule("0 */6 * * *", () => {
    runDiscovery().catch((err) => {
      logger.error({ err }, "Scheduled discovery scan failed");
    });
  });
  logger.info("Auto-discovery engine scheduled (every 6h)");

  // Real Google Search Console ingestion: pull Search Analytics (clicks /
  // impressions / CTR / position, top queries, top pages) for every connected
  // GSC account into the matching websites. Runs every 6h, offset from
  // discovery so newly discovered sites are ingested on the next pass.
  cron.schedule("30 */6 * * *", () => {
    runGscIngestion().catch((err) => {
      logger.error({ err }, "Scheduled GSC ingestion failed");
    });
  });
  logger.info("GSC Search Analytics ingestion scheduled (every 6h)");

  // GA4 session ingestion: every 6h, offset 45 min after GSC so newly
  // discovered sites get search + analytics on roughly the same pass. Real
  // Google Analytics Data API — only runs against connected accounts.
  cron.schedule("45 */6 * * *", () => {
    runGa4Ingestion().catch((err) => {
      logger.error({ err }, "Scheduled GA4 ingestion failed");
    });
  });
  logger.info("GA4 analytics ingestion scheduled (every 6h)");

  // Cloudflare analytics ingestion: every 6h, offset to spread API load. Real
  // Cloudflare GraphQL analytics — only runs against connected accounts.
  cron.schedule("50 */6 * * *", () => {
    runCloudflareIngestion().catch((err) => {
      logger.error({ err }, "Scheduled Cloudflare ingestion failed");
    });
  });
  logger.info("Cloudflare analytics ingestion scheduled (every 6h)");

  // Weekly AI Digest: every Monday at 08:00. Refresh the portfolio insights
  // first, then compose the top-10-actions digest for the team.
  cron.schedule("0 8 * * 1", () => {
    (async () => {
      await generateInsights("portfolio", null, "schedule", true);
      await generateDigest("schedule");
    })().catch((err) => {
      logger.error({ err }, "Scheduled weekly AI digest failed");
    });
  });
  logger.info("Weekly AI digest scheduled (Mondays 08:00)");

  // SERP tracking: run hourly and let each site's config (daily/weekly cadence)
  // decide whether it is actually due. Uses REAL Google rankings when DataForSEO
  // is configured; otherwise falls back to the deterministic simulator (gated by
  // the simulated-data flag). A site only incurs cost once it has priority
  // keywords + an enabled config, so the team controls scope from the UI.
  const serpLive = dataForSeoConfigured();
  cron.schedule("0 * * * *", () => {
    if (!serpLive && !simulatedDataEnabled()) return;
    runSerpTracking({ triggeredBy: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled SERP tracking run failed");
    });
  });
  logger.info(
    serpLive
      ? "SERP tracking scheduled (hourly, per-site cadence) — live DataForSEO"
      : simulatedDataEnabled()
        ? "SERP tracking scheduled (hourly, per-site cadence) — simulated"
        : "SERP tracking disabled (no DataForSEO creds, simulated data off)",
  );

  // Technical SEO crawl: run every 6 hours and let each site's weekly cadence
  // decide whether it is actually due. Real ingestion (PageSpeed Insights + live
  // crawler), so it is always on and NOT gated by the simulated-data flag; the
  // crawl is rate-limited and yields between sites.
  cron.schedule("15 */6 * * *", () => {
    runTechnicalCrawl({ triggeredBy: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled technical crawl failed");
    });
  });
  logger.info("Technical SEO crawl scheduled (every 6h, per-site weekly cadence)");

  // Anomaly + critical alert detection: daily at 06:30 UTC (before the workday).
  // Anomaly detection uses a rolling, day-of-week-aware baseline over daily
  // metrics; critical checks scan connections/posts/merchant/traffic.
  cron.schedule("30 6 * * *", () => {
    (async () => {
      await runAnomalyDetection({ triggeredBy: "schedule" });
      await runCriticalChecks({ triggeredBy: "schedule" });
    })().catch((err) => {
      logger.error({ err }, "Scheduled alert detection failed");
    });
  });
  logger.info("Alert detection scheduled (daily 06:30)");

  // Ingestion watchdog stale-data check: daily at 06:40, right after alert
  // detection. Raises an alert for any website whose daily metrics have gone
  // stale (no fresh rows in 3+ days) so a silent ingestion outage is noticed.
  cron.schedule("40 6 * * *", () => {
    runStaleDataCheck().catch((err) => {
      logger.error({ err }, "Scheduled ingestion stale-data check failed");
    });
  });
  logger.info("Ingestion stale-data watchdog scheduled (daily 06:40)");

  // Uptime / SSL monitoring: every 5 minutes. Simulated deterministically per
  // 5-minute bucket (no live pinging of 400+ domains); resilient + self-pruning.
  cron.schedule("*/5 * * * *", () => {
    if (!simulatedDataEnabled()) return;
    runUptimeChecks({ triggeredBy: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled uptime check failed");
    });
  });
  logger.info(
    simulatedDataEnabled()
      ? "Uptime monitoring scheduled (every 5 min)"
      : "Uptime monitoring disabled (simulated data off)",
  );

  // AI Search Visibility: daily at 06:45 UTC. Appends today's per-bot AI
  // crawler activity, refreshes the robots.txt/llms.txt audit snapshot, and
  // recomputes the AI Visibility Score per tracked site. Seeded/deterministic.
  cron.schedule("45 6 * * *", () => {
    if (!simulatedDataEnabled()) return;
    runAiVisibilityChecks({ triggeredBy: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled AI visibility checks failed");
    });
  });
  logger.info(
    simulatedDataEnabled()
      ? "AI visibility checks scheduled (daily 06:45)"
      : "AI visibility checks disabled (simulated data off)",
  );

  // UTM attribution: daily at 07:00 UTC. Extends each published post's seeded
  // sessions/conversions/revenue through today (capped at 90 days).
  cron.schedule("0 7 * * *", () => {
    if (!simulatedDataEnabled()) return;
    regenerateAllAttribution().catch((err) => {
      logger.error({ err }, "Scheduled attribution regeneration failed");
    });
  });
  logger.info(
    simulatedDataEnabled()
      ? "UTM attribution regeneration scheduled (daily 07:00)"
      : "UTM attribution regeneration disabled (simulated data off)",
  );

  // Paid channels & call tracking: daily at 07:15 UTC. Pulls real Google Ads
  // performance when configured; otherwise appends seeded/deterministic demo data
  // only while the simulated-data flag is on.
  cron.schedule("15 7 * * *", () => {
    if (!paidChannelsSourceConfigured() && !simulatedDataEnabled()) return;
    runPaidIngestion({ triggeredBy: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled paid ingestion failed");
    });
  });
  logger.info(
    paidChannelsSourceConfigured()
      ? "Paid channel ingestion scheduled (daily 07:15, Google Ads live)"
      : simulatedDataEnabled()
        ? "Paid channel ingestion scheduled (daily 07:15, simulated)"
        : "Paid channel ingestion disabled (no source configured)",
  );

  // Reviews & local reputation: daily at 07:30 UTC. Appends today's local-search
  // performance + new GBP reviews per tracked location and raises ≤3★ negative
  // review alerts. Seeded/deterministic — never auto-posts responses.
  cron.schedule("30 7 * * *", () => {
    if (!simulatedDataEnabled()) return;
    runReviewsIngestion({ triggeredBy: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled reviews ingestion failed");
    });
  });
  logger.info(
    simulatedDataEnabled()
      ? "Reviews ingestion scheduled (daily 07:30)"
      : "Reviews ingestion disabled (simulated data off)",
  );

  // Database backup: nightly at 02:00 UTC. Runs a real pg_dump, verifies the
  // archive via pg_restore --list, prunes to the most recent 14, and records the
  // run in backup_runs. Data insurance for the historical archive.
  cron.schedule("0 2 * * *", () => {
    runBackup({ trigger: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled database backup failed");
    });
  });
  logger.info("Database backup scheduled (nightly 02:00)");

  // Catch-up freshness check: autoscale instances only run while traffic
  // arrives, so the fixed 02:00 slot can be slept through. On startup (i.e. as
  // soon as any request wakes a new instance) and every hour thereafter, run a
  // backup if the newest completed one is older than 24h.
  const backupFreshnessTick = async (label: string) => {
    try {
      await ensureFreshBackup();
    } catch (err) {
      logger.error({ err }, `${label} backup freshness check failed`);
    }
    // Staleness watchdog: if we STILL have no durable backup in the last 48h
    // (catch-up keeps failing, uploads broken, etc.), raise a critical alert;
    // it auto-resolves once a fresh durable backup completes.
    try {
      await checkBackupStaleness();
    } catch (err) {
      logger.error({ err }, `${label} backup staleness check failed`);
    }
  };
  setTimeout(() => {
    void backupFreshnessTick("Startup");
  }, 15_000);
  cron.schedule("10 * * * *", () => {
    void backupFreshnessTick("Hourly");
  });
  logger.info("Backup freshness catch-up scheduled (startup + hourly)");

  // Backup integrity check: fires daily at 03:00 UTC (after the nightly backup),
  // but the admin-configurable cadence (off/daily/weekly, default weekly) gates
  // whether it actually runs on a given tick. Runs the guarded scratch-DB restore
  // smoke test against the most recent backup and raises a critical alert if it
  // can't be restored. Turns "data insurance" into an always-on guarantee.
  cron.schedule("0 3 * * *", () => {
    void (async () => {
      try {
        const cadence = await getIntegrityCadence();
        if (!shouldRunIntegrityCheckNow(cadence)) {
          logger.info({ cadence }, "Backup integrity check skipped for this tick");
          return;
        }
        await runScheduledIntegrityCheck({ triggeredBy: "schedule" });
      } catch (err) {
        logger.error({ err }, "Scheduled backup integrity check failed");
      }
    })();
  });
  logger.info("Backup integrity check scheduled (daily 03:00, cadence-gated)");
});
httpServer.on("upgrade", async (req, socket, head) => {
  if (!req.url?.startsWith("/api/nexus/openclaw")) { socket.destroy(); return; }
  try {
    const origin = req.headers.origin ? new URL(req.headers.origin).host : "";
    if (!origin || ![req.headers.host, req.headers["x-forwarded-host"]].includes(origin)) { socket.destroy(); return; }
    const response = await fetch(`http://127.0.0.1:${port}/api/nexus/openclaw-authorize`, {
      headers: { cookie: req.headers.cookie ?? "", host: req.headers.host ?? "" },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) { socket.destroy(); return; }
    const user = await response.json() as { identity: string };
    req.headers["x-forwarded-user"] = user.identity;
    req.headers["x-openclaw-scopes"] = "operator.read,operator.write";
    req.headers["x-forwarded-proto"] = "https";
    req.headers["x-forwarded-host"] = req.headers.host ?? "";
    await openclawProxy.upgrade?.(req, socket as Socket, head);
  } catch { socket.destroy(); }
});
