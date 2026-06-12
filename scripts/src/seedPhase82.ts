import {
  db,
  websitesTable,
  usersTable,
  alertsTable,
  alertDeliveriesTable,
  notificationPreferencesTable,
  uptimeChecksTable,
} from "@workspace/db";

/**
 * Deterministic backfill for Phase 8.2: Alerting & Anomaly Detection.
 *
 * Seeds:
 *  - Historical uptime checks (last ~24h, 5-minute buckets) so the uptime
 *    summary + dashboard column have data immediately.
 *  - A spread of alerts across every type/severity — including the types that
 *    have no live data source (manual_action, security_issue, index_drop) so
 *    the Alerts page demonstrates the full taxonomy.
 *  - In-app notification deliveries for the alerts (so the bell has unread
 *    items), fanned out to every user with default in-app delivery.
 *  - Default notification preferences for every user that lacks a row.
 *
 * Re-running is safe — it clears and re-inserts the Phase 8.2 tables.
 */

// ── Deterministic generators ─────────────────────────────────────────────────
function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type AlertType = (typeof alertsTable.$inferInsert)["type"];
type Severity = (typeof alertsTable.$inferInsert)["severity"];

const SEED_SPECS: {
  type: AlertType;
  severity: Severity;
  title: (domain: string) => string;
  message: (domain: string) => string;
  needsSite: boolean;
}[] = [
  {
    type: "manual_action",
    severity: "critical",
    needsSite: true,
    title: (d) => `Manual action on ${d}`,
    message: (d) =>
      `Google Search Console reported a manual action (unnatural links) on ${d}. Review and submit a reconsideration request.`,
  },
  {
    type: "security_issue",
    severity: "critical",
    needsSite: true,
    title: (d) => `Security issue detected on ${d}`,
    message: (d) =>
      `Search Console flagged a possible security issue (social engineering content) on ${d}. Investigate immediately.`,
  },
  {
    type: "index_drop",
    severity: "high",
    needsSite: true,
    title: (d) => `Indexed pages dropped on ${d}`,
    message: (d) =>
      `${d} lost a significant share of indexed pages week-over-week. Check coverage report for exclusions.`,
  },
  {
    type: "anomaly_clicks",
    severity: "high",
    needsSite: true,
    title: (d) => `Clicks anomaly on ${d}`,
    message: (d) =>
      `${d} clicks fell well below the day-of-week baseline. Possible ranking or seasonal shift.`,
  },
  {
    type: "merchant_disapproval",
    severity: "medium",
    needsSite: true,
    title: (d) => `Products disapproved on ${d}`,
    message: (d) =>
      `Google Merchant Center disapproved products for ${d}. Resolve to restore Shopping visibility.`,
  },
  {
    type: "ssl_expiring",
    severity: "medium",
    needsSite: true,
    title: (d) => `SSL expiring for ${d}`,
    message: (d) => `The SSL certificate for ${d} expires soon. Renew to avoid browser warnings.`,
  },
  {
    type: "connection_broken",
    severity: "high",
    needsSite: false,
    title: () => `Google Analytics connection error`,
    message: () =>
      `The Google Analytics connection returned an auth error. Reconnect to resume syncing.`,
  },
  {
    type: "post_failed",
    severity: "low",
    needsSite: false,
    title: () => `Scheduled post failed on X`,
    message: () => `A scheduled post failed to publish on X (rate limited). Review the Publisher queue.`,
  },
];

async function main() {
  const [websites, users] = await Promise.all([
    db.select().from(websitesTable),
    db.select().from(usersTable),
  ]);

  if (websites.length === 0) {
    console.error("No websites found — run the base seed first.");
    process.exit(1);
  }

  // Clear Phase 8.2 tables (deliveries cascade from alerts, but clear explicitly).
  await db.delete(alertDeliveriesTable);
  await db.delete(alertsTable);
  await db.delete(uptimeChecksTable);

  // ── Default notification preferences for every user ────────────────────────
  let prefsCreated = 0;
  for (const u of users) {
    const [row] = await db
      .insert(notificationPreferencesTable)
      .values({ userId: u.id })
      .onConflictDoNothing()
      .returning();
    if (row) prefsCreated++;
  }

  // ── Historical uptime checks: last 24h in 5-minute buckets ─────────────────
  const now = Date.now();
  const BUCKET_MS = 5 * 60 * 1000;
  const buckets = Math.floor((24 * 60) / 5); // 288 buckets
  // Limit to a deterministic subset of sites to keep the row count reasonable.
  const monitored = [...websites]
    .sort((a, b) => a.id - b.id)
    .slice(0, Math.min(60, websites.length));

  const uptimeRows: (typeof uptimeChecksTable.$inferInsert)[] = [];
  for (const site of monitored) {
    const sslDays = Math.floor(mulberry32(hashString(`${site.domain}|ssl`))() * 120);
    const sslExpiresAt = new Date(now + sslDays * 24 * 60 * 60 * 1000);
    for (let b = buckets - 1; b >= 0; b--) {
      const checkedAt = new Date(now - b * BUCKET_MS);
      const bucketIdx = Math.floor(checkedAt.getTime() / BUCKET_MS);
      const rndDown = mulberry32(hashString(`${site.domain}|uptime|${bucketIdx}`))();
      const isUp = rndDown > 0.02;
      const responseMs =
        120 + Math.floor(mulberry32(hashString(`${site.domain}|ms|${bucketIdx}`))() * 480);
      uptimeRows.push({
        websiteId: site.id,
        status: isUp ? "up" : "down",
        responseMs: isUp ? responseMs : null,
        statusCode: isUp ? 200 : 503,
        sslValid: sslDays > 0,
        sslExpiresAt,
        checkedAt,
      });
    }
  }
  const CHUNK = 500;
  for (let i = 0; i < uptimeRows.length; i += CHUNK) {
    await db.insert(uptimeChecksTable).values(uptimeRows.slice(i, i + CHUNK));
  }

  // ── Seeded alerts across the full taxonomy ─────────────────────────────────
  // Deterministically pick distinct sites for site-scoped alerts.
  const siteRand = mulberry32(hashString("phase82|alert-sites"));
  const sorted = [...websites].sort((a, b) => a.id - b.id);

  const inAppUsers = users; // default prefs = in-app on
  let alertCount = 0;
  let deliveryCount = 0;
  let specIdx = 0;

  for (const spec of SEED_SPECS) {
    // Create 2 alerts per spec for variety, on different sites.
    for (let k = 0; k < 2; k++) {
      const site = spec.needsSite
        ? sorted[Math.floor(siteRand() * sorted.length)]
        : null;
      const domain = site?.domain ?? "portfolio";
      const ageHours = Math.floor(mulberry32(hashString(`phase82|${specIdx}|${k}`))() * 72);
      const createdAt = new Date(now - ageHours * 60 * 60 * 1000);
      // A third of seeded alerts are already acknowledged for workflow variety.
      const ack = (specIdx + k) % 3 === 0;

      const [alert] = await db
        .insert(alertsTable)
        .values({
          type: spec.type,
          severity: spec.severity,
          status: ack ? "acknowledged" : "open",
          websiteId: site?.id ?? null,
          title: spec.title(domain),
          message: spec.message(domain),
          dedupeKey: `seed:${spec.type}:${specIdx}:${k}`,
          acknowledgedByUserId: ack ? (users[0]?.id ?? null) : null,
          acknowledgedAt: ack ? new Date(createdAt.getTime() + 60 * 60 * 1000) : null,
          createdAt,
          updatedAt: createdAt,
        })
        .returning();
      alertCount++;

      // Fan out in-app deliveries to all users (some pre-read for variety).
      for (const u of inAppUsers) {
        const read = mulberry32(hashString(`phase82|read|${alert.id}|${u.id}`))() < 0.4;
        await db.insert(alertDeliveriesTable).values({
          alertId: alert.id,
          userId: u.id,
          channel: "in_app",
          status: "sent",
          readAt: read ? new Date(createdAt.getTime() + 30 * 60 * 1000) : null,
          createdAt,
        });
        deliveryCount++;
      }
    }
    specIdx++;
  }

  console.log(
    `Phase 8.2 seed complete: ${alertCount} alerts, ${deliveryCount} in-app deliveries, ` +
      `${uptimeRows.length} uptime checks across ${monitored.length} sites, ` +
      `${prefsCreated} default preference row(s) created.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
