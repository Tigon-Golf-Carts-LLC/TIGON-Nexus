import { Router } from "express";
import { db, websitesTable } from "@workspace/db";
import { eq, isNotNull } from "drizzle-orm";
import { requireAuth, requireAdmin, requireAnalyst } from "../middlewares/requireAuth";
import { PurchaseTwilioNumberBody, SetTwilioNumberBody } from "@workspace/api-zod";
import { writeAuditLog } from "../lib/auditLog";
import {
  getTwilioStatus,
  searchAvailableNumbers,
  purchaseNumber,
  getCallAnalytics,
  getUsageTotals,
  isTwilioConfigured,
  TwilioApiError,
} from "../lib/twilio";

const router = Router();

const E164 = /^\+[1-9]\d{1,14}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseDateRange(req: { query: Record<string, unknown> }): { startDate: string; endDate: string } | null {
  const startDate = typeof req.query.startDate === "string" ? req.query.startDate : "";
  const endDate = typeof req.query.endDate === "string" ? req.query.endDate : "";
  if (!ISO_DATE.test(startDate) || !ISO_DATE.test(endDate)) return null;
  return { startDate, endDate };
}

router.get("/twilio/status", requireAuth, async (req, res) => {
  try {
    const status = await getTwilioStatus();
    res.json(status);
  } catch (err) {
    req.log.error({ err }, "Failed to get Twilio status");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/twilio/available-numbers", requireAuth, requireAdmin, async (req, res) => {
  try {
    const country = typeof req.query.country === "string" ? req.query.country.trim() : "";
    if (!country) {
      res.status(400).json({ error: "country is required" });
      return;
    }
    const areaCode = typeof req.query.areaCode === "string" ? req.query.areaCode.trim() : undefined;
    const contains = typeof req.query.contains === "string" ? req.query.contains.trim() : undefined;

    if (!(await isTwilioConfigured())) {
      res.status(409).json({ error: "Twilio is not configured" });
      return;
    }
    const numbers = await searchAvailableNumbers(country, areaCode || undefined, contains || undefined);
    res.json({ numbers });
  } catch (err) {
    req.log.error({ err }, "Failed to search Twilio numbers");
    const message = err instanceof TwilioApiError ? err.message : "Failed to search numbers";
    res.status(502).json({ error: message });
  }
});

router.post("/twilio/purchase-number", requireAuth, requireAdmin, async (req, res) => {
  try {
    const parsed = PurchaseTwilioNumberBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request body" });
      return;
    }
    const { websiteId, phoneNumber } = parsed.data;
    if (!E164.test(phoneNumber)) {
      res.status(400).json({ error: "phoneNumber must be E.164 format (e.g. +15551234567)" });
      return;
    }

    const site = await db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
    if (!site) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    if (!(await isTwilioConfigured())) {
      res.status(409).json({ error: "Twilio is not configured" });
      return;
    }

    const purchased = await purchaseNumber(phoneNumber);

    await db
      .update(websitesTable)
      .set({ twilioPhoneNumber: purchased.phoneNumber })
      .where(eq(websitesTable.id, websiteId));

    await writeAuditLog({
      entityType: "data_source",
      entityId: String(websiteId),
      action: "twilio_number_purchased",
      actorEmail: req.userEmail,
      summary: `Purchased Twilio number ${purchased.phoneNumber} for ${site.domain}`,
    }).catch(() => {});

    res.json({ websiteId, phoneNumber: purchased.phoneNumber });
  } catch (err) {
    req.log.error({ err }, "Failed to purchase Twilio number");
    const message = err instanceof TwilioApiError ? err.message : "Failed to purchase number";
    res.status(502).json({ error: message });
  }
});

router.patch("/twilio/websites/:websiteId/number", requireAuth, requireAnalyst, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    if (Number.isNaN(websiteId)) {
      res.status(400).json({ error: "Invalid websiteId" });
      return;
    }
    const parsed = SetTwilioNumberBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request body" });
      return;
    }
    const raw = parsed.data.phoneNumber;
    const phoneNumber = raw && raw.trim() !== "" ? raw.trim() : null;
    if (phoneNumber !== null && !E164.test(phoneNumber)) {
      res.status(400).json({ error: "phoneNumber must be E.164 format (e.g. +15551234567)" });
      return;
    }

    const site = await db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
    if (!site) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    await db.update(websitesTable).set({ twilioPhoneNumber: phoneNumber }).where(eq(websitesTable.id, websiteId));

    await writeAuditLog({
      entityType: "data_source",
      entityId: String(websiteId),
      action: phoneNumber ? "twilio_number_set" : "twilio_number_cleared",
      actorEmail: req.userEmail,
      summary: phoneNumber
        ? `Set Twilio number ${phoneNumber} for ${site.domain}`
        : `Cleared Twilio number for ${site.domain}`,
    }).catch(() => {});

    res.json({ websiteId, phoneNumber });
  } catch (err) {
    req.log.error({ err }, "Failed to set Twilio number");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/twilio/call-analytics", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.query.websiteId);
    if (Number.isNaN(websiteId)) {
      res.status(400).json({ error: "Invalid websiteId" });
      return;
    }
    const range = parseDateRange(req);
    if (!range) {
      res.status(400).json({ error: "startDate and endDate (YYYY-MM-DD) are required" });
      return;
    }

    const site = await db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
    if (!site) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    if (!site.twilioPhoneNumber) {
      res.json({
        available: false,
        message: "No phone number assigned to this asset",
        phoneNumber: null,
        inbound: 0,
        outbound: 0,
        total: 0,
        recentCalls: [],
      });
      return;
    }

    try {
      const analytics = await getCallAnalytics(site.twilioPhoneNumber, range.startDate, range.endDate);
      res.json({
        available: true,
        message: null,
        phoneNumber: site.twilioPhoneNumber,
        inbound: analytics.inbound,
        outbound: analytics.outbound,
        total: analytics.total,
        recentCalls: analytics.recentCalls,
      });
    } catch (err) {
      req.log.warn({ err, websiteId }, "Twilio call analytics fetch failed");
      res.json({
        available: false,
        message: "Call analytics temporarily unavailable",
        phoneNumber: site.twilioPhoneNumber,
        inbound: 0,
        outbound: 0,
        total: 0,
        recentCalls: [],
      });
    }
  } catch (err) {
    req.log.error({ err }, "Failed to get call analytics");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/twilio/call-report", requireAuth, async (req, res) => {
  try {
    const range = parseDateRange(req);
    if (!range) {
      res.status(400).json({ error: "startDate and endDate (YYYY-MM-DD) are required" });
      return;
    }

    const sites = await db
      .select({ id: websitesTable.id, domain: websitesTable.domain, twilioPhoneNumber: websitesTable.twilioPhoneNumber })
      .from(websitesTable)
      .where(isNotNull(websitesTable.twilioPhoneNumber));

    if (!(await isTwilioConfigured())) {
      res.json({
        available: false,
        message: "Twilio is not configured",
        startDate: range.startDate,
        endDate: range.endDate,
        rows: [],
        accountTotals: { inbound: 0, outbound: 0, total: 0 },
      });
      return;
    }

    const rows = await Promise.all(
      sites.map(async (s) => {
        try {
          const a = await getCallAnalytics(s.twilioPhoneNumber as string, range.startDate, range.endDate);
          return {
            websiteId: s.id,
            domain: s.domain,
            phoneNumber: s.twilioPhoneNumber,
            inbound: a.inbound,
            outbound: a.outbound,
            total: a.total,
          };
        } catch (err) {
          req.log.warn({ err, websiteId: s.id }, "Call report row failed");
          return {
            websiteId: s.id,
            domain: s.domain,
            phoneNumber: s.twilioPhoneNumber,
            inbound: null,
            outbound: null,
            total: null,
          };
        }
      }),
    );

    let accountTotals = { inbound: 0, outbound: 0, total: 0 };
    let message: string | null = null;
    try {
      accountTotals = await getUsageTotals(range.startDate, range.endDate);
    } catch (err) {
      req.log.warn({ err }, "Twilio usage totals failed");
      message = "Account totals temporarily unavailable";
    }

    res.json({
      available: true,
      message,
      startDate: range.startDate,
      endDate: range.endDate,
      rows,
      accountTotals,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to build call report");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
