import cron from "node-cron";
import app from "./app";
import { logger } from "./lib/logger";
import { runDiscovery } from "./lib/discoveryEngine";
import { generateInsights, generateDigest } from "./lib/aiService";
import { runSerpTracking } from "./lib/serpService";
import { runTechnicalCrawl } from "./lib/technicalSeoService";
import { runAiVisibilityChecks } from "./lib/aiVisibilityService";
import { regenerateAllAttribution } from "./lib/attributionService";
import { runPaidIngestion } from "./lib/paidChannelsService";
import { runReviewsIngestion } from "./lib/reviewsService";
import {
  runBackup,
  runScheduledIntegrityCheck,
  getIntegrityCadence,
  shouldRunIntegrityCheckNow,
} from "./lib/backupService";
import {
  runAnomalyDetection,
  runCriticalChecks,
  runUptimeChecks,
} from "./lib/alertService";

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

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");

  // Auto-discovery engine: re-scan connected accounts for newly added
  // properties every 6 hours. Failures are isolated per connection so the
  // schedule keeps running across the whole portfolio.
  cron.schedule("0 */6 * * *", () => {
    runDiscovery().catch((err) => {
      logger.error({ err }, "Scheduled discovery scan failed");
    });
  });
  logger.info("Auto-discovery engine scheduled (every 6h)");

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
  // decide whether it is actually due. Seeded, deterministic — no live API calls.
  cron.schedule("0 * * * *", () => {
    runSerpTracking({ triggeredBy: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled SERP tracking run failed");
    });
  });
  logger.info("SERP tracking scheduled (hourly, per-site cadence)");

  // Technical SEO crawl: run every 6 hours and let each site's weekly cadence
  // decide whether it is actually due. Seeded/deterministic crawl — no live
  // network calls; per-site work is tiny and yields between sites.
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

  // Uptime / SSL monitoring: every 5 minutes. Simulated deterministically per
  // 5-minute bucket (no live pinging of 400+ domains); resilient + self-pruning.
  cron.schedule("*/5 * * * *", () => {
    runUptimeChecks({ triggeredBy: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled uptime check failed");
    });
  });
  logger.info("Uptime monitoring scheduled (every 5 min)");

  // AI Search Visibility: daily at 06:45 UTC. Appends today's per-bot AI
  // crawler activity, refreshes the robots.txt/llms.txt audit snapshot, and
  // recomputes the AI Visibility Score per tracked site. Seeded/deterministic.
  cron.schedule("45 6 * * *", () => {
    runAiVisibilityChecks({ triggeredBy: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled AI visibility checks failed");
    });
  });
  logger.info("AI visibility checks scheduled (daily 06:45)");

  // UTM attribution: daily at 07:00 UTC. Extends each published post's seeded
  // sessions/conversions/revenue through today (capped at 90 days).
  cron.schedule("0 7 * * *", () => {
    regenerateAllAttribution().catch((err) => {
      logger.error({ err }, "Scheduled attribution regeneration failed");
    });
  });
  logger.info("UTM attribution regeneration scheduled (daily 07:00)");

  // Paid channels & call tracking: daily at 07:15 UTC. Appends today's campaign
  // daily performance + tracked phone calls for paid sites. Seeded/deterministic.
  cron.schedule("15 7 * * *", () => {
    runPaidIngestion({ triggeredBy: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled paid ingestion failed");
    });
  });
  logger.info("Paid channel ingestion scheduled (daily 07:15)");

  // Reviews & local reputation: daily at 07:30 UTC. Appends today's local-search
  // performance + new GBP reviews per tracked location and raises ≤3★ negative
  // review alerts. Seeded/deterministic — never auto-posts responses.
  cron.schedule("30 7 * * *", () => {
    runReviewsIngestion({ triggeredBy: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled reviews ingestion failed");
    });
  });
  logger.info("Reviews ingestion scheduled (daily 07:30)");

  // Database backup: nightly at 02:00 UTC. Runs a real pg_dump, verifies the
  // archive via pg_restore --list, prunes to the most recent 14, and records the
  // run in backup_runs. Data insurance for the historical archive.
  cron.schedule("0 2 * * *", () => {
    runBackup({ trigger: "schedule" }).catch((err) => {
      logger.error({ err }, "Scheduled database backup failed");
    });
  });
  logger.info("Database backup scheduled (nightly 02:00)");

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
