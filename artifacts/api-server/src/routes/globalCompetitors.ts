import { Router } from "express";
import {
  db,
  globalCompetitorsTable,
  websiteCompetitorsTable,
  websitesTable,
  type GlobalCompetitor,
} from "@workspace/db";
import { asc, eq } from "drizzle-orm";
import { requireAuth, requireAnalyst } from "../middlewares/requireAuth";
import {
  AddGlobalCompetitorBody,
  UpdateGlobalCompetitorBody,
  ImportGlobalCompetitorsBody,
} from "@workspace/api-zod";
import { writeAuditLog } from "../lib/auditLog";

const router = Router();

type TrackedSite = { websiteId: number; websiteName: string };

// Same hostname normalization used by the "add from directory" bulk flow, so the
// tracked-on join matches exactly what that flow writes into website_competitors.
function hostnameFromUrl(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return url.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
  }
}

// Map of competitor domain -> websites that track it (via website_competitors).
async function loadTrackedSitesByDomain(): Promise<Map<string, TrackedSite[]>> {
  const rows = await db
    .select({
      domain: websiteCompetitorsTable.domain,
      websiteId: websitesTable.id,
      displayName: websitesTable.displayName,
      websiteDomain: websitesTable.domain,
    })
    .from(websiteCompetitorsTable)
    .innerJoin(websitesTable, eq(websiteCompetitorsTable.websiteId, websitesTable.id));

  const byDomain = new Map<string, TrackedSite[]>();
  for (const row of rows) {
    const key = row.domain.toLowerCase();
    const list = byDomain.get(key) ?? [];
    if (!list.some((s) => s.websiteId === row.websiteId)) {
      list.push({ websiteId: row.websiteId, websiteName: row.displayName ?? row.websiteDomain });
    }
    byDomain.set(key, list);
  }
  return byDomain;
}

function formatCompetitor(c: GlobalCompetitor, trackedByDomain?: Map<string, TrackedSite[]>) {
  const trackedOn = trackedByDomain?.get(hostnameFromUrl(c.url)) ?? [];
  return {
    id: c.id,
    name: c.name,
    url: c.url,
    location: c.location ?? null,
    state: c.state ?? null,
    createdAt: c.createdAt.toISOString(),
    trackedOn,
  };
}

// Normalize a pasted URL so the list stays tidy ("example.com" → "https://example.com").
function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

router.get("/global-competitors", requireAuth, async (req, res) => {
  try {
    const rows = await db
      .select()
      .from(globalCompetitorsTable)
      .orderBy(asc(globalCompetitorsTable.name));
    const trackedByDomain = await loadTrackedSitesByDomain();
    res.json(rows.map((c) => formatCompetitor(c, trackedByDomain)));
  } catch (err) {
    req.log.error({ err }, "Failed to list global competitors");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/global-competitors", requireAuth, requireAnalyst, async (req, res) => {
  try {
    const parsed = AddGlobalCompetitorBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
      return;
    }
    const { name, url, location, state } = parsed.data;

    // Same hostname-based dedupe as the CSV import: "https://www.X.com" and
    // "x.com" are the same business, so block a second copy with a clear 409.
    const host = hostnameOf(url);
    if (!host) {
      res.status(400).json({ error: "Invalid website URL" });
      return;
    }
    const existingUrls = await db
      .select({ url: globalCompetitorsTable.url })
      .from(globalCompetitorsTable);
    if (existingUrls.some((r) => hostnameOf(r.url) === host)) {
      res.status(409).json({
        error: `A competitor with the website "${host}" is already in the directory`,
      });
      return;
    }

    // The DB-level unique index on hostname is the real guard: if another
    // request inserts the same business between our read check and this
    // insert, onConflictDoNothing returns no row and we report the 409.
    const [created] = await db
      .insert(globalCompetitorsTable)
      .values({
        name: name.trim(),
        url: normalizeUrl(url),
        hostname: host,
        location: location?.trim() || null,
        state: state?.trim() || null,
        createdByUserId: req.userId ?? null,
      })
      .onConflictDoNothing({ target: globalCompetitorsTable.hostname })
      .returning();

    if (!created) {
      res.status(409).json({
        error: `A competitor with the website "${host}" is already in the directory`,
      });
      return;
    }

    await writeAuditLog({
      actorUserId: req.userId ?? null,
      actorEmail: req.userEmail ?? null,
      action: "global_competitor.add",
      entityType: "global_competitor",
      entityId: created.id,
      summary: `Added global competitor "${created.name}" (${created.url})`,
      metadata: { name: created.name, url: created.url, state: created.state },
    });

    res.status(201).json(formatCompetitor(created, await loadTrackedSitesByDomain()));
  } catch (err) {
    req.log.error({ err }, "Failed to add global competitor");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Extract a comparable hostname ("https://www.Example.com/x" → "example.com")
// so duplicate detection matches the same business regardless of URL formatting.
function hostnameOf(url: string): string | null {
  try {
    const host = new URL(normalizeUrl(url)).hostname.toLowerCase();
    return host.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

router.post("/global-competitors/import", requireAuth, requireAnalyst, async (req, res) => {
  try {
    const parsed = ImportGlobalCompetitorsBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
      return;
    }

    const existing = await db
      .select({ url: globalCompetitorsTable.url })
      .from(globalCompetitorsTable);
    const seen = new Set(
      existing.map((r) => hostnameOf(r.url)).filter((h): h is string => !!h),
    );

    const skippedHostnames: string[] = [];
    let invalid = 0;
    const toInsert: (typeof globalCompetitorsTable.$inferInsert)[] = [];
    for (const row of parsed.data.rows) {
      const host = hostnameOf(row.url);
      if (!row.name.trim() || !host) {
        invalid++;
        continue;
      }
      if (seen.has(host)) {
        skippedHostnames.push(host);
        continue;
      }
      seen.add(host);
      toInsert.push({
        name: row.name.trim(),
        url: normalizeUrl(row.url),
        hostname: host,
        location: row.location?.trim() || null,
        state: row.state?.trim() || null,
        createdByUserId: req.userId ?? null,
      });
    }

    let added = 0;
    if (toInsert.length > 0) {
      // onConflictDoNothing + the unique hostname index closes the race where
      // a concurrent import or manual add inserts a hostname after our read
      // check above — conflicting rows are dropped by the DB and reported as
      // skipped instead of duplicated or blowing up the whole batch.
      const created = await db
        .insert(globalCompetitorsTable)
        .values(toInsert)
        .onConflictDoNothing({ target: globalCompetitorsTable.hostname })
        .returning();
      added = created.length;

      if (added < toInsert.length) {
        const insertedHosts = new Set(created.map((c) => c.hostname));
        for (const row of toInsert) {
          if (!insertedHosts.has(row.hostname)) skippedHostnames.push(row.hostname);
        }
      }

      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "global_competitor.import",
        entityType: "global_competitor",
        entityId: null,
        summary: `Imported ${added} global competitor${added !== 1 ? "s" : ""} from CSV (${skippedHostnames.length + invalid} skipped)`,
        metadata: { added, skippedDuplicates: skippedHostnames.length, skippedInvalid: invalid },
      });
    }

    res.json({
      added,
      skipped: skippedHostnames.length + invalid,
      skippedHostnames,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to import global competitors");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.patch(
  "/global-competitors/:competitorId",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const competitorId = Number(req.params.competitorId);
      const parsed = UpdateGlobalCompetitorBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
        return;
      }

      const existing = await db.query.globalCompetitorsTable.findFirst({
        where: eq(globalCompetitorsTable.id, competitorId),
      });
      if (!existing) {
        res.status(404).json({ error: "Competitor not found" });
        return;
      }

      const patch: Partial<typeof globalCompetitorsTable.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (parsed.data.name !== undefined) patch.name = parsed.data.name.trim();
      if (parsed.data.url !== undefined) {
        // Keep the dedupe hostname column in sync with the edited URL.
        const host = hostnameOf(parsed.data.url);
        if (!host) {
          res.status(400).json({ error: "Invalid website URL" });
          return;
        }
        patch.url = normalizeUrl(parsed.data.url);
        patch.hostname = host;
      }
      if (parsed.data.location !== undefined) patch.location = parsed.data.location?.trim() || null;
      if (parsed.data.state !== undefined) patch.state = parsed.data.state?.trim() || null;

      const [updated] = await db
        .update(globalCompetitorsTable)
        .set(patch)
        .where(eq(globalCompetitorsTable.id, competitorId))
        .returning();

      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "global_competitor.update",
        entityType: "global_competitor",
        entityId: competitorId,
        summary: `Updated global competitor "${updated.name}"`,
        metadata: { patch: parsed.data },
      });

      res.json(formatCompetitor(updated, await loadTrackedSitesByDomain()));
    } catch (err) {
      // Unique hostname index: editing a URL into another entry's hostname.
      if ((err as { code?: string })?.code === "23505") {
        res.status(409).json({
          error: "A competitor with that website is already in the directory",
        });
        return;
      }
      req.log.error({ err }, "Failed to update global competitor");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

router.delete(
  "/global-competitors/:competitorId",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const competitorId = Number(req.params.competitorId);
      const existing = await db.query.globalCompetitorsTable.findFirst({
        where: eq(globalCompetitorsTable.id, competitorId),
      });
      if (!existing) {
        res.status(404).json({ error: "Competitor not found" });
        return;
      }

      await db.delete(globalCompetitorsTable).where(eq(globalCompetitorsTable.id, competitorId));

      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "global_competitor.delete",
        entityType: "global_competitor",
        entityId: competitorId,
        summary: `Removed global competitor "${existing.name}"`,
        metadata: { name: existing.name, url: existing.url },
      });

      res.status(204).send();
    } catch (err) {
      req.log.error({ err }, "Failed to delete global competitor");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

export default router;
