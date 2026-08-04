import { Router } from "express";
import {
  db,
  alertsTable,
  alertDeliveriesTable,
  notificationPreferencesTable,
  websitesTable,
  appSettingsTable,
} from "@workspace/db";
import { and, eq, desc, isNull, sql } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/requireAuth";
import {
  FireTestAlertBody,
  UpdateAlertPreferencesBody,
  SetSlackWebhookBody,
  ListAlertsQueryParams,
  ListNotificationsQueryParams,
} from "@workspace/api-zod";
import { writeAuditLog } from "../lib/auditLog";
import { encrypt, decrypt } from "../lib/crypto";
import {
  fireTestAlert,
  runAnomalyDetection,
  runCriticalChecks,
  runSerpKeywordMovementAlerts,
  getUptimeSummary,
  SLACK_WEBHOOK_KEY,
} from "../lib/alertService";

const router = Router();

function num(v: string | null): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
}

type AlertRow = typeof alertsTable.$inferSelect;

function formatAlert(a: AlertRow, websiteDomain?: string | null) {
  return {
    id: a.id,
    type: a.type,
    severity: a.severity,
    status: a.status,
    websiteId: a.websiteId,
    websiteDomain: websiteDomain ?? null,
    title: a.title,
    message: a.message,
    metric: a.metric,
    value: num(a.value),
    baseline: num(a.baseline),
    deviation: num(a.deviation),
    payload: a.payload ?? null,
    acknowledgedAt: a.acknowledgedAt?.toISOString() ?? null,
    resolvedAt: a.resolvedAt?.toISOString() ?? null,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

const DEFAULT_PREFS = {
  channelInApp: true,
  channelEmail: false,
  channelSlack: false,
  minSeverity: "medium" as const,
  mutedTypes: [] as string[],
  starredSitesOnly: false,
};

function maskUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}/…`;
  } catch {
    return "configured";
  }
}

// ── Alerts ────────────────────────────────────────────────────────────────────
router.get("/alerts", requireAuth, async (req, res) => {
  try {
    const parsed = ListAlertsQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid query", details: parsed.error.issues });
      return;
    }
    const q = parsed.data;
    const conds = [];
    if (q.status) conds.push(eq(alertsTable.status, q.status));
    if (q.severity) conds.push(eq(alertsTable.severity, q.severity));
    if (q.type) conds.push(eq(alertsTable.type, q.type as AlertRow["type"]));
    if (q.websiteId != null) conds.push(eq(alertsTable.websiteId, q.websiteId));
    const limit = Math.min(q.limit ?? 100, 500);

    const rows = await db
      .select({ alert: alertsTable, domain: websitesTable.domain })
      .from(alertsTable)
      .leftJoin(websitesTable, eq(alertsTable.websiteId, websitesTable.id))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(alertsTable.createdAt))
      .limit(limit);

    res.json(rows.map((r) => formatAlert(r.alert, r.domain)));
  } catch (err) {
    req.log.error({ err }, "Failed to list alerts");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/alerts/test", requireAuth, requireAdmin, async (req, res) => {
  try {
    const parsed = FireTestAlertBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request body", details: parsed.error.issues });
      return;
    }
    const alert = await fireTestAlert({
      severity: parsed.data.severity,
      message: parsed.data.message,
      websiteId: parsed.data.websiteId ?? null,
      actor: { userId: req.userId, email: req.userEmail },
    });
    res.status(201).json(formatAlert(alert));
  } catch (err) {
    req.log.error({ err }, "Failed to fire test alert");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/alerts/run-detection", requireAuth, requireAdmin, async (req, res) => {
  try {
    const actor = { userId: req.userId, email: req.userEmail };
    const [anomaliesFound, criticalFound, keywordMovementFound] = await Promise.all([
      runAnomalyDetection({ triggeredBy: "manual", actor }),
      runCriticalChecks({ triggeredBy: "manual", actor }),
      runSerpKeywordMovementAlerts({ triggeredBy: "manual", actor }),
    ]);
    res.json({
      anomaliesFound,
      criticalFound,
      keywordMovementFound,
      alertsCreated: anomaliesFound + criticalFound + keywordMovementFound,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to run alert detection");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/alerts/uptime-summary", requireAuth, async (req, res) => {
  try {
    res.json(await getUptimeSummary());
  } catch (err) {
    req.log.error({ err }, "Failed to get uptime summary");
    res.status(500).json({ error: "Internal server error" });
  }
});

async function loadAlertWithDomain(id: number) {
  const [row] = await db
    .select({ alert: alertsTable, domain: websitesTable.domain })
    .from(alertsTable)
    .leftJoin(websitesTable, eq(alertsTable.websiteId, websitesTable.id))
    .where(eq(alertsTable.id, id))
    .limit(1);
  return row;
}

router.post("/alerts/:id/acknowledge", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const existing = await loadAlertWithDomain(id);
    if (!existing) {
      res.status(404).json({ error: "Alert not found" });
      return;
    }
    if (existing.alert.status === "resolved") {
      res.status(409).json({ error: "Cannot acknowledge a resolved alert" });
      return;
    }
    if (existing.alert.status === "acknowledged") {
      res.json(formatAlert(existing.alert, existing.domain));
      return;
    }
    const [updated] = await db
      .update(alertsTable)
      .set({
        status: "acknowledged",
        acknowledgedByUserId: req.userId ?? null,
        acknowledgedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(alertsTable.id, id))
      .returning();

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "alert.acknowledged",
      entityType: "alert",
      entityId: id,
      summary: `Acknowledged alert: ${existing.alert.title}`,
    });
    res.json(formatAlert(updated, existing.domain));
  } catch (err) {
    req.log.error({ err }, "Failed to acknowledge alert");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/alerts/:id/resolve", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const existing = await loadAlertWithDomain(id);
    if (!existing) {
      res.status(404).json({ error: "Alert not found" });
      return;
    }
    if (existing.alert.status === "resolved") {
      res.json(formatAlert(existing.alert, existing.domain));
      return;
    }
    const [updated] = await db
      .update(alertsTable)
      .set({
        status: "resolved",
        resolvedByUserId: req.userId ?? null,
        resolvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(alertsTable.id, id))
      .returning();

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "alert.resolved",
      entityType: "alert",
      entityId: id,
      summary: `Resolved alert: ${existing.alert.title}`,
    });
    res.json(formatAlert(updated, existing.domain));
  } catch (err) {
    req.log.error({ err }, "Failed to resolve alert");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Notifications (current user's in-app deliveries) ──────────────────────────
function formatNotification(
  d: typeof alertDeliveriesTable.$inferSelect,
  a: AlertRow,
  domain?: string | null,
) {
  return {
    id: d.id,
    alertId: d.alertId,
    channel: d.channel,
    read: d.readAt != null,
    readAt: d.readAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
    alert: formatAlert(a, domain),
  };
}

router.get("/notifications", requireAuth, async (req, res) => {
  try {
    const parsed = ListNotificationsQueryParams.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid query", details: parsed.error.issues });
      return;
    }
    const { unreadOnly, limit } = parsed.data;
    const conds = [
      eq(alertDeliveriesTable.userId, req.userId!),
      eq(alertDeliveriesTable.channel, "in_app"),
    ];
    if (unreadOnly) conds.push(isNull(alertDeliveriesTable.readAt));

    const rows = await db
      .select({
        delivery: alertDeliveriesTable,
        alert: alertsTable,
        domain: websitesTable.domain,
      })
      .from(alertDeliveriesTable)
      .innerJoin(alertsTable, eq(alertDeliveriesTable.alertId, alertsTable.id))
      .leftJoin(websitesTable, eq(alertsTable.websiteId, websitesTable.id))
      .where(and(...conds))
      .orderBy(desc(alertDeliveriesTable.createdAt))
      .limit(Math.min(limit ?? 50, 200));

    res.json(rows.map((r) => formatNotification(r.delivery, r.alert, r.domain)));
  } catch (err) {
    req.log.error({ err }, "Failed to list notifications");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/notifications/unread-count", requireAuth, async (req, res) => {
  try {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(alertDeliveriesTable)
      .where(
        and(
          eq(alertDeliveriesTable.userId, req.userId!),
          eq(alertDeliveriesTable.channel, "in_app"),
          isNull(alertDeliveriesTable.readAt),
        ),
      );
    res.json({ count: row?.count ?? 0 });
  } catch (err) {
    req.log.error({ err }, "Failed to count unread notifications");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/notifications/read-all", requireAuth, async (req, res) => {
  try {
    const updated = await db
      .update(alertDeliveriesTable)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(alertDeliveriesTable.userId, req.userId!),
          eq(alertDeliveriesTable.channel, "in_app"),
          isNull(alertDeliveriesTable.readAt),
        ),
      )
      .returning({ id: alertDeliveriesTable.id });
    res.json({ count: updated.length });
  } catch (err) {
    req.log.error({ err }, "Failed to mark all notifications read");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/notifications/:id/read", requireAuth, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const [updated] = await db
      .update(alertDeliveriesTable)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(alertDeliveriesTable.id, id),
          eq(alertDeliveriesTable.userId, req.userId!),
        ),
      )
      .returning();
    if (!updated) {
      res.status(404).json({ error: "Notification not found" });
      return;
    }
    const [alertRow] = await db
      .select({ alert: alertsTable, domain: websitesTable.domain })
      .from(alertsTable)
      .leftJoin(websitesTable, eq(alertsTable.websiteId, websitesTable.id))
      .where(eq(alertsTable.id, updated.alertId))
      .limit(1);
    res.json(formatNotification(updated, alertRow.alert, alertRow.domain));
  } catch (err) {
    req.log.error({ err }, "Failed to mark notification read");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Notification preferences ──────────────────────────────────────────────────
router.get("/alert-preferences", requireAuth, async (req, res) => {
  try {
    const pref = await db.query.notificationPreferencesTable.findFirst({
      where: eq(notificationPreferencesTable.userId, req.userId!),
    });
    if (!pref) {
      res.json(DEFAULT_PREFS);
      return;
    }
    res.json({
      channelInApp: pref.channelInApp,
      channelEmail: pref.channelEmail,
      channelSlack: pref.channelSlack,
      minSeverity: pref.minSeverity,
      mutedTypes: pref.mutedTypes ?? [],
      starredSitesOnly: pref.starredSitesOnly,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get alert preferences");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/alert-preferences", requireAuth, async (req, res) => {
  try {
    const parsed = UpdateAlertPreferencesBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request body", details: parsed.error.issues });
      return;
    }
    const body = parsed.data;
    const existing = await db.query.notificationPreferencesTable.findFirst({
      where: eq(notificationPreferencesTable.userId, req.userId!),
    });

    const merged = {
      channelInApp: body.channelInApp ?? existing?.channelInApp ?? DEFAULT_PREFS.channelInApp,
      channelEmail: body.channelEmail ?? existing?.channelEmail ?? DEFAULT_PREFS.channelEmail,
      channelSlack: body.channelSlack ?? existing?.channelSlack ?? DEFAULT_PREFS.channelSlack,
      minSeverity: body.minSeverity ?? existing?.minSeverity ?? DEFAULT_PREFS.minSeverity,
      mutedTypes: body.mutedTypes ?? existing?.mutedTypes ?? DEFAULT_PREFS.mutedTypes,
      starredSitesOnly:
        body.starredSitesOnly ?? existing?.starredSitesOnly ?? DEFAULT_PREFS.starredSitesOnly,
    };

    let saved;
    if (existing) {
      [saved] = await db
        .update(notificationPreferencesTable)
        .set({ ...merged, updatedAt: new Date() })
        .where(eq(notificationPreferencesTable.userId, req.userId!))
        .returning();
    } else {
      [saved] = await db
        .insert(notificationPreferencesTable)
        .values({ userId: req.userId!, ...merged })
        .returning();
    }

    res.json({
      channelInApp: saved.channelInApp,
      channelEmail: saved.channelEmail,
      channelSlack: saved.channelSlack,
      minSeverity: saved.minSeverity,
      mutedTypes: saved.mutedTypes ?? [],
      starredSitesOnly: saved.starredSitesOnly,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to update alert preferences");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ── Slack webhook (admin) ─────────────────────────────────────────────────────
async function readSlackSetting() {
  return db.query.appSettingsTable.findFirst({
    where: eq(appSettingsTable.key, SLACK_WEBHOOK_KEY),
  });
}

router.get("/settings/slack-webhook", requireAuth, requireAdmin, async (req, res) => {
  try {
    const row = await readSlackSetting();
    if (!row?.valueEncrypted) {
      res.json({ configured: false, maskedUrl: null, updatedAt: null });
      return;
    }
    let masked: string | null = null;
    try {
      masked = maskUrl(decrypt(row.valueEncrypted));
    } catch {
      masked = "configured";
    }
    res.json({
      configured: true,
      maskedUrl: masked,
      updatedAt: row.updatedAt.toISOString(),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to read Slack webhook");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/settings/slack-webhook", requireAuth, requireAdmin, async (req, res) => {
  try {
    const parsed = SetSlackWebhookBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request body", details: parsed.error.issues });
      return;
    }
    const url = parsed.data.url.trim();
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      res.status(400).json({ error: "Invalid URL" });
      return;
    }
    if (parsedUrl.protocol !== "https:") {
      res.status(400).json({ error: "Slack webhook URL must use https" });
      return;
    }

    const valueEncrypted = encrypt(url);
    const existing = await readSlackSetting();
    let saved;
    if (existing) {
      [saved] = await db
        .update(appSettingsTable)
        .set({ valueEncrypted, updatedByUserId: req.userId ?? null, updatedAt: new Date() })
        .where(eq(appSettingsTable.key, SLACK_WEBHOOK_KEY))
        .returning();
    } else {
      [saved] = await db
        .insert(appSettingsTable)
        .values({
          key: SLACK_WEBHOOK_KEY,
          valueEncrypted,
          updatedByUserId: req.userId ?? null,
        })
        .returning();
    }

    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "settings.slack_webhook_set",
      entityType: "app_setting",
      entityId: SLACK_WEBHOOK_KEY,
      summary: "Updated Slack webhook URL",
    });

    res.json({
      configured: true,
      maskedUrl: maskUrl(url),
      updatedAt: saved.updatedAt.toISOString(),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to set Slack webhook");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/settings/slack-webhook", requireAuth, requireAdmin, async (req, res) => {
  try {
    await db.delete(appSettingsTable).where(eq(appSettingsTable.key, SLACK_WEBHOOK_KEY));
    await writeAuditLog({
      actorUserId: req.userId,
      actorEmail: req.userEmail,
      action: "settings.slack_webhook_deleted",
      entityType: "app_setting",
      entityId: SLACK_WEBHOOK_KEY,
      summary: "Removed Slack webhook URL",
    });
    res.json({ configured: false, maskedUrl: null, updatedAt: null });
  } catch (err) {
    req.log.error({ err }, "Failed to delete Slack webhook");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
