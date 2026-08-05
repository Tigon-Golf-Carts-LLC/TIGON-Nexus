import { Router } from "express";
import {
  db,
  websitesTable,
  websitePriorityKeywordsTable,
  websiteCompetitorsTable,
  globalCompetitorsTable,
  competitorStrategyNotesTable,
  usersTable,
  serpRecommendationsTable,
  serpRecommendationStepCompletionsTable,
  type PriorityKeyword,
  type Competitor,
  type SerpRecommendationStepCompletion,
} from "@workspace/db";
import { and, asc, desc, eq, ilike, inArray, sql } from "drizzle-orm";
import { requireAuth, requireAnalyst } from "../middlewares/requireAuth";
import {
  AddPriorityKeywordBody,
  AddCompetitorBody,
  AddCompetitorsFromDirectoryBody,
  UpdateSerpConfigBody,
} from "@workspace/api-zod";
import { writeAuditLog } from "../lib/auditLog";
import {
  getSerpConfigWithCost,
  upsertSerpConfig,
  ensureSerpConfig,
  getShareOfVoice,
  getKeywordRankings,
  getCompetitorMovements,
  getSerpFeatureOwnership,
  runSerpTracking,
  runSerpTrackingForSite,
  getCompetitorKeywordProfile,
  discoverCompetitorKeywords,
  estimateRankedKeywordsCost,
  RANKED_KEYWORDS_DEFAULT_LIMIT,
  RANKED_KEYWORDS_TASK_COST_USD,
  RANKED_KEYWORDS_PER_RESULT_COST_USD,
  DataForSeoNotConfiguredError,
  DiscoveryFailedError,
} from "../lib/serpService";
import {
  generateSerpRecommendations,
  listSerpRecommendations,
  latestSerpRun,
  resolveActionType,
  NoSerpDataError,
} from "../lib/serpAiService";
import { crawlSitemap, crawlOneSitemap, listSitemaps } from "../lib/sitemapService";
import { websiteSitemapsTable } from "@workspace/db";
import { GenerationInProgressError } from "../lib/aiService";
import { simulatedDataEnabled, SIMULATED_DISABLED_MESSAGE } from "../lib/featureFlags";
import { dataForSeoConfigured } from "../lib/dataForSeo";
import { z } from "zod/v4";
import {
  listPageFocusKeywords,
  setPageFocusKeyword,
  listDeclines,
  createDecline,
  updateRecommendationUrl,
  buildStrategyNotesMarkdown,
} from "../lib/serpStrategyService";

const router = Router();

function formatKeyword(k: PriorityKeyword) {
  return {
    id: k.id,
    websiteId: k.websiteId,
    keyword: k.keyword,
    source: k.source,
    createdAt: k.createdAt.toISOString(),
  };
}

function formatCompetitor(c: Competitor) {
  return {
    id: c.id,
    websiteId: c.websiteId,
    domain: c.domain,
    label: c.label ?? null,
    createdAt: c.createdAt.toISOString(),
  };
}

async function findWebsite(websiteId: number) {
  return db.query.websitesTable.findFirst({ where: eq(websitesTable.id, websiteId) });
}

// ── Priority keywords ────────────────────────────────────────────────────────
router.get("/websites/:websiteId/keywords", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const rows = await db
      .select()
      .from(websitePriorityKeywordsTable)
      .where(eq(websitePriorityKeywordsTable.websiteId, websiteId))
      .orderBy(asc(websitePriorityKeywordsTable.keyword));
    res.json(rows.map(formatKeyword));
  } catch (err) {
    req.log.error({ err }, "Failed to list priority keywords");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Paginated/sortable/searchable variant used by the Priority Keywords card so
// portfolios with tens of thousands of tracked keywords stay fast: the page
// only ever fetches one page of rows plus a count, never the full list.
router.get("/priority-keywords", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.query.websiteId);
    if (!Number.isInteger(websiteId) || websiteId <= 0) {
      res.status(400).json({ error: "websiteId is required" });
      return;
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const sortBy = ["keyword", "createdAt", "source"].includes(String(req.query.sortBy))
      ? (String(req.query.sortBy) as "keyword" | "createdAt" | "source")
      : "keyword";
    const sortDir = req.query.sortDir === "desc" ? "desc" : "asc";

    const conditions = [eq(websitePriorityKeywordsTable.websiteId, websiteId)];
    if (search) {
      // Escape LIKE wildcards so a literal "%" in the search box behaves.
      const escaped = search.replace(/[\\%_]/g, (c) => `\\${c}`);
      conditions.push(ilike(websitePriorityKeywordsTable.keyword, `%${escaped}%`));
    }
    const where = and(...conditions);

    const sortColumn = {
      keyword: websitePriorityKeywordsTable.keyword,
      createdAt: websitePriorityKeywordsTable.createdAt,
      source: websitePriorityKeywordsTable.source,
    }[sortBy];
    const orderPrimary = sortDir === "desc" ? desc(sortColumn) : asc(sortColumn);

    const [rows, [{ total }]] = await Promise.all([
      db
        .select()
        .from(websitePriorityKeywordsTable)
        .where(where)
        // Secondary sort by id keeps pagination stable when the primary
        // column has ties (e.g. many keywords added in the same batch).
        .orderBy(orderPrimary, asc(websitePriorityKeywordsTable.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(websitePriorityKeywordsTable)
        .where(where),
    ]);

    res.json({ keywords: rows.map(formatKeyword), total, page, pageSize });
  } catch (err) {
    req.log.error({ err }, "Failed to search priority keywords");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/websites/:websiteId/keywords", requireAuth, requireAnalyst, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const website = await findWebsite(websiteId);
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    const parsed = AddPriorityKeywordBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
      return;
    }
    const keyword = parsed.data.keyword.trim();
    if (!keyword) {
      res.status(400).json({ error: "Keyword cannot be empty" });
      return;
    }

    // Targeted duplicate check — never load the whole keyword list (sites can
    // track tens of thousands of keywords).
    const [dupe] = await db
      .select({ id: websitePriorityKeywordsTable.id })
      .from(websitePriorityKeywordsTable)
      .where(
        and(
          eq(websitePriorityKeywordsTable.websiteId, websiteId),
          sql`lower(${websitePriorityKeywordsTable.keyword}) = lower(${keyword})`,
        ),
      )
      .limit(1);
    if (dupe) {
      res.status(409).json({ error: "Keyword already tracked" });
      return;
    }

    const [created] = await db
      .insert(websitePriorityKeywordsTable)
      .values({
        websiteId,
        keyword,
        source: parsed.data.source ?? "manual",
        createdByUserId: req.userId ?? null,
      })
      .returning();

    // Ensure a SERP config row exists so the site is picked up by the tracker.
    await ensureSerpConfig(websiteId, req.userId ?? null);

    await writeAuditLog({
      actorUserId: req.userId ?? null,
      actorEmail: req.userEmail ?? null,
      action: "competitor.keyword_add",
      entityType: "website",
      entityId: websiteId,
      summary: `Added priority keyword "${keyword}" to ${website.domain}`,
      metadata: { keyword, source: created.source },
    });

    res.status(201).json(formatKeyword(created));
  } catch (err) {
    req.log.error({ err }, "Failed to add priority keyword");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/websites/:websiteId/keywords/bulk", requireAuth, requireAnalyst, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const website = await findWebsite(websiteId);
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }

    const raw = req.body as { keywords?: unknown };
    if (!Array.isArray(raw.keywords) || raw.keywords.length === 0) {
      res.status(400).json({ error: "keywords must be a non-empty array" });
      return;
    }
    if (raw.keywords.length > 10000) {
      res.status(400).json({ error: "Maximum 10,000 keywords per bulk import" });
      return;
    }

    const incoming: string[] = raw.keywords
      .map((k) => (typeof k === "string" ? k.trim() : ""))
      .filter(Boolean);

    if (incoming.length === 0) {
      res.status(400).json({ error: "No valid keywords provided" });
      return;
    }

    // Only pull the keyword column for the dedupe pass — the table can hold
    // tens of thousands of rows per site.
    const existing = await db
      .select({ keyword: websitePriorityKeywordsTable.keyword })
      .from(websitePriorityKeywordsTable)
      .where(eq(websitePriorityKeywordsTable.websiteId, websiteId));

    // Dedupe against BOTH pre-existing rows and earlier values in this same
    // batch (case-insensitively) — the DB unique constraint is case-sensitive,
    // so without this an import containing "Golf Cart" and "golf cart" would
    // insert both.
    const seen = new Set(existing.map((k) => k.keyword.toLowerCase()));
    const toInsert: string[] = [];
    for (const k of incoming) {
      const lower = k.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      toInsert.push(k);
    }
    const skipped = incoming.length - toInsert.length;

    let created: (typeof websitePriorityKeywordsTable.$inferSelect)[] = [];
    if (toInsert.length > 0) {
      created = await db
        .insert(websitePriorityKeywordsTable)
        .values(
          toInsert.map((k) => ({
            websiteId,
            keyword: k,
            source: "manual" as const,
            createdByUserId: req.userId ?? null,
          })),
        )
        .onConflictDoNothing()
        .returning();

      await ensureSerpConfig(websiteId, req.userId ?? null);

      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "competitor.keyword_bulk_add",
        entityType: "website",
        entityId: websiteId,
        summary: `Bulk-added ${created.length} priority keyword${created.length !== 1 ? "s" : ""} to ${website.domain}`,
        metadata: { added: created.length, skipped, keywords: toInsert },
      });
    }

    res.json({
      added: created.length,
      skipped,
      keywords: created.map(formatKeyword),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to bulk-add priority keywords");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete(
  "/websites/:websiteId/keywords/:keywordId",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const keywordId = Number(req.params.keywordId);
      const [deleted] = await db
        .delete(websitePriorityKeywordsTable)
        .where(
          and(
            eq(websitePriorityKeywordsTable.id, keywordId),
            eq(websitePriorityKeywordsTable.websiteId, websiteId),
          ),
        )
        .returning();
      if (!deleted) {
        res.status(404).json({ error: "Keyword not found" });
        return;
      }
      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "competitor.keyword_remove",
        entityType: "website",
        entityId: websiteId,
        summary: `Removed priority keyword "${deleted.keyword}"`,
        metadata: { keyword: deleted.keyword },
      });
      res.status(204).end();
    } catch (err) {
      req.log.error({ err }, "Failed to delete priority keyword");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── Competitors ──────────────────────────────────────────────────────────────
router.get("/websites/:websiteId/competitors", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const rows = await db
      .select()
      .from(websiteCompetitorsTable)
      .where(eq(websiteCompetitorsTable.websiteId, websiteId))
      .orderBy(asc(websiteCompetitorsTable.domain));
    res.json(rows.map(formatCompetitor));
  } catch (err) {
    req.log.error({ err }, "Failed to list competitors");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/websites/:websiteId/competitors", requireAuth, requireAnalyst, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const website = await findWebsite(websiteId);
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    const parsed = AddCompetitorBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
      return;
    }
    const domain = parsed.data.domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
    if (!domain) {
      res.status(400).json({ error: "Domain cannot be empty" });
      return;
    }

    const existing = await db.query.websiteCompetitorsTable.findFirst({
      where: and(
        eq(websiteCompetitorsTable.websiteId, websiteId),
        eq(websiteCompetitorsTable.domain, domain),
      ),
    });
    if (existing) {
      res.status(409).json({ error: "Competitor already tracked" });
      return;
    }

    const [created] = await db
      .insert(websiteCompetitorsTable)
      .values({
        websiteId,
        domain,
        label: parsed.data.label ?? null,
        createdByUserId: req.userId ?? null,
      })
      .returning();

    // Ensure a SERP config row exists so the site is picked up by the tracker.
    await ensureSerpConfig(websiteId, req.userId ?? null);

    await writeAuditLog({
      actorUserId: req.userId ?? null,
      actorEmail: req.userEmail ?? null,
      action: "competitor.add",
      entityType: "website",
      entityId: websiteId,
      summary: `Added competitor ${domain} to ${website.domain}`,
      metadata: { domain },
    });

    res.status(201).json(formatCompetitor(created));
  } catch (err) {
    req.log.error({ err }, "Failed to add competitor");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Bulk-add every global-directory competitor in the selected state(s) as a
// named competitor for this website. Domains are derived from the directory
// URLs and deduped (case-insensitively) against already-tracked competitors.
router.post(
  "/websites/:websiteId/competitors/from-directory",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const website = await findWebsite(websiteId);
      if (!website) {
        res.status(404).json({ error: "Website not found" });
        return;
      }

      const parsed = AddCompetitorsFromDirectoryBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
        return;
      }
      const wantedStates = new Set(
        parsed.data.states.map((s) => s.trim().toLowerCase()).filter(Boolean),
      );
      if (wantedStates.size === 0) {
        res.status(400).json({ error: "At least one state is required" });
        return;
      }

      const directory = await db.select().from(globalCompetitorsTable);
      const candidates = directory.filter(
        (c) => c.state && wantedStates.has(c.state.trim().toLowerCase()),
      );

      const existing = await db
        .select({ domain: websiteCompetitorsTable.domain })
        .from(websiteCompetitorsTable)
        .where(eq(websiteCompetitorsTable.websiteId, websiteId));
      const existingDomains = new Set(existing.map((c) => c.domain.toLowerCase()));

      const toInsert: { domain: string; label: string | null }[] = [];
      let skipped = 0;
      for (const c of candidates) {
        let domain = "";
        try {
          domain = new URL(c.url).hostname.toLowerCase();
        } catch {
          domain = c.url.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
        }
        if (!domain || existingDomains.has(domain)) {
          skipped++;
          continue;
        }
        existingDomains.add(domain); // dedupe within the batch too
        toInsert.push({ domain, label: c.name || null });
      }

      let created: Competitor[] = [];
      if (toInsert.length > 0) {
        created = await db
          .insert(websiteCompetitorsTable)
          .values(
            toInsert.map((c) => ({
              websiteId,
              domain: c.domain,
              label: c.label,
              createdByUserId: req.userId ?? null,
            })),
          )
          .onConflictDoNothing()
          .returning();

        // A concurrent add can make onConflictDoNothing swallow rows — count
        // those as skipped so the reported numbers stay honest.
        skipped += toInsert.length - created.length;

        await ensureSerpConfig(websiteId, req.userId ?? null);

        await writeAuditLog({
          actorUserId: req.userId ?? null,
          actorEmail: req.userEmail ?? null,
          action: "competitor.bulk_add_from_directory",
          entityType: "website",
          entityId: websiteId,
          summary: `Added ${created.length} competitor${created.length !== 1 ? "s" : ""} from the directory (${parsed.data.states.join(", ")}) to ${website.domain}`,
          metadata: { states: parsed.data.states, added: created.length, skipped },
        });
      }

      res.json({
        added: created.length,
        skipped,
        competitors: created.map(formatCompetitor),
      });
    } catch (err) {
      req.log.error({ err }, "Failed to add competitors from directory");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

router.delete(
  "/websites/:websiteId/competitors/:competitorId",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const competitorId = Number(req.params.competitorId);
      const [deleted] = await db
        .delete(websiteCompetitorsTable)
        .where(
          and(
            eq(websiteCompetitorsTable.id, competitorId),
            eq(websiteCompetitorsTable.websiteId, websiteId),
          ),
        )
        .returning();
      if (!deleted) {
        res.status(404).json({ error: "Competitor not found" });
        return;
      }
      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "competitor.remove",
        entityType: "website",
        entityId: websiteId,
        summary: `Removed competitor ${deleted.domain}`,
        metadata: { domain: deleted.domain },
      });
      res.status(204).end();
    } catch (err) {
      req.log.error({ err }, "Failed to delete competitor");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── SERP config ──────────────────────────────────────────────────────────────
router.get("/websites/:websiteId/serp-config", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const config = await getSerpConfigWithCost(websiteId);
    if (!config) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    res.json(config);
  } catch (err) {
    req.log.error({ err }, "Failed to get SERP config");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/websites/:websiteId/serp-config", requireAuth, requireAnalyst, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const website = await findWebsite(websiteId);
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    const parsed = UpdateSerpConfigBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
      return;
    }
    await upsertSerpConfig(
      websiteId,
      {
        frequency: parsed.data.frequency,
        enabled: parsed.data.enabled,
        sitemapUrl: parsed.data.sitemapUrl,
      },
      req.userId ?? null,
    );
    await writeAuditLog({
      actorUserId: req.userId ?? null,
      actorEmail: req.userEmail ?? null,
      action: "competitor.config_update",
      entityType: "website",
      entityId: websiteId,
      summary: `Updated SERP tracking config for ${website.domain}`,
      metadata: {
        frequency: parsed.data.frequency,
        enabled: parsed.data.enabled,
        sitemapUrl: parsed.data.sitemapUrl,
      },
    });
    const config = await getSerpConfigWithCost(websiteId);
    res.json(config);
  } catch (err) {
    req.log.error({ err }, "Failed to update SERP config");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post(
  "/websites/:websiteId/sitemap/crawl",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const website = await findWebsite(websiteId);
      if (!website) {
        res.status(404).json({ error: "Website not found" });
        return;
      }
      const result = await crawlSitemap(websiteId);
      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "competitor.sitemap_crawl",
        entityType: "website",
        entityId: websiteId,
        summary: `Crawled sitemap for ${website.domain} (${result.pageCount} pages)`,
        metadata: { pageCount: result.pageCount },
      });
      res.json(result);
    } catch (err) {
      req.log.error({ err }, "Failed to crawl sitemap");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── Multi-sitemap management ──────────────────────────────────────────────────

router.get("/websites/:websiteId/sitemaps", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const sitemaps = await listSitemaps(websiteId);
    res.json(sitemaps);
  } catch (err) {
    req.log.error({ err }, "Failed to list sitemaps");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post(
  "/websites/:websiteId/sitemaps",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const website = await findWebsite(websiteId);
      if (!website) { res.status(404).json({ error: "Website not found" }); return; }

      const parsed = z.object({
        url: z.string().url().max(2000),
        label: z.string().max(200).optional(),
      }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid body", details: parsed.error.flatten() });
        return;
      }

      const [entry] = await db
        .insert(websiteSitemapsTable)
        .values({ websiteId, url: parsed.data.url, label: parsed.data.label ?? null })
        .onConflictDoNothing()
        .returning();

      if (!entry) {
        // URL already exists for this website
        res.status(409).json({ error: "That sitemap URL is already added for this asset." });
        return;
      }

      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "competitor.sitemap_added",
        entityType: "website",
        entityId: websiteId,
        summary: `Added sitemap ${parsed.data.url} to "${website.domain}"`,
        metadata: { url: parsed.data.url },
      });

      res.status(201).json(entry);
    } catch (err) {
      req.log.error({ err }, "Failed to add sitemap");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

router.delete(
  "/websites/:websiteId/sitemaps/:sitemapId",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const sitemapId = Number(req.params.sitemapId);
      const website = await findWebsite(websiteId);
      if (!website) { res.status(404).json({ error: "Website not found" }); return; }

      const existing = await db.query.websiteSitemapsTable.findFirst({
        where: eq(websiteSitemapsTable.id, sitemapId),
      });
      if (!existing || existing.websiteId !== websiteId) {
        res.status(404).json({ error: "Sitemap not found" });
        return;
      }

      await db.delete(websiteSitemapsTable).where(eq(websiteSitemapsTable.id, sitemapId));

      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "competitor.sitemap_deleted",
        entityType: "website",
        entityId: websiteId,
        summary: `Deleted sitemap ${existing.url} from "${website.domain}"`,
        metadata: { url: existing.url },
      });

      res.status(204).send();
    } catch (err) {
      req.log.error({ err }, "Failed to delete sitemap");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

router.post(
  "/websites/:websiteId/sitemaps/:sitemapId/crawl",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const sitemapId = Number(req.params.sitemapId);
      const website = await findWebsite(websiteId);
      if (!website) { res.status(404).json({ error: "Website not found" }); return; }

      const existing = await db.query.websiteSitemapsTable.findFirst({
        where: eq(websiteSitemapsTable.id, sitemapId),
      });
      if (!existing || existing.websiteId !== websiteId) {
        res.status(404).json({ error: "Sitemap not found" });
        return;
      }

      const result = await crawlOneSitemap(sitemapId);

      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "competitor.sitemap_crawl",
        entityType: "website",
        entityId: websiteId,
        summary: `Crawled sitemap ${existing.url} for "${website.domain}" (${result.pageCount} pages)`,
        metadata: { url: existing.url, pageCount: result.pageCount },
      });

      res.json(result);
    } catch (err) {
      req.log.error({ err }, "Failed to crawl sitemap entry");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── Share of voice + movements + features ────────────────────────────────────
router.get("/websites/:websiteId/share-of-voice", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const sov = await getShareOfVoice(websiteId);
    if (!sov) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    res.json(sov);
  } catch (err) {
    req.log.error({ err }, "Failed to get share of voice");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get(
  "/websites/:websiteId/competitor-movements/:period",
  requireAuth,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      if (req.params.period !== "week" && req.params.period !== "month") {
        res.status(400).json({ error: "Invalid period. Expected 'week' or 'month'." });
        return;
      }
      const period = req.params.period;
      const movements = await getCompetitorMovements(websiteId, period);
      if (!movements) {
        res.status(404).json({ error: "Website not found" });
        return;
      }
      res.json(movements);
    } catch (err) {
      req.log.error({ err }, "Failed to get competitor movements");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

router.get("/websites/:websiteId/serp-features", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const features = await getSerpFeatureOwnership(websiteId);
    if (!features) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    res.json(features);
  } catch (err) {
    req.log.error({ err }, "Failed to get SERP features");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/websites/:websiteId/keyword-rankings", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const rankings = await getKeywordRankings(websiteId);
    if (!rankings) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    res.json(rankings);
  } catch (err) {
    req.log.error({ err }, "Failed to get keyword rankings");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Every keyword a competitor ranks for (beyond the user's tracked list),
// pulled from a prior discovery run. No API call / no spend here.
router.get(
  "/websites/:websiteId/competitors/:competitorId/ranked-keywords",
  requireAuth,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const competitorId = Number(req.params.competitorId);
      const profile = await getCompetitorKeywordProfile(websiteId, competitorId);
      if (!profile) {
        res.status(404).json({ error: "Competitor not found" });
        return;
      }
      res.json({
        ...profile,
        defaultLimit: RANKED_KEYWORDS_DEFAULT_LIMIT,
        estimatedCostUsd: estimateRankedKeywordsCost(RANKED_KEYWORDS_DEFAULT_LIMIT),
        taskCostUsd: RANKED_KEYWORDS_TASK_COST_USD,
        perResultCostUsd: RANKED_KEYWORDS_PER_RESULT_COST_USD,
        dataForSeoConfigured: dataForSeoConfigured(),
      });
    } catch (err) {
      req.log.error({ err }, "Failed to get competitor ranked keywords");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// Run (or re-run) a real, metered DataForSEO Labs "Ranked Keywords" discovery
// for one competitor. Manual and cost-confirmed on the client before this is
// ever called — this route trusts the caller to have shown the estimate.
router.post(
  "/websites/:websiteId/competitors/:competitorId/discover-keywords",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const competitorId = Number(req.params.competitorId);
      const limit = Number.isFinite(Number(req.body?.limit))
        ? Number(req.body.limit)
        : RANKED_KEYWORDS_DEFAULT_LIMIT;
      if (limit <= 0 || limit > 1000) {
        res.status(400).json({ error: "limit must be between 1 and 1000" });
        return;
      }

      const profile = await discoverCompetitorKeywords(websiteId, competitorId, {
        limit,
        triggeredByUserId: req.userId ?? null,
      });
      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "competitor.keyword_discovery",
        entityType: "website",
        entityId: websiteId,
        summary: `Discovered ${profile.keywordCount} ranked keywords for ${profile.domain}`,
        metadata: { competitorId, keywordCount: profile.keywordCount },
      });
      res.json({
        ...profile,
        defaultLimit: RANKED_KEYWORDS_DEFAULT_LIMIT,
        estimatedCostUsd: estimateRankedKeywordsCost(RANKED_KEYWORDS_DEFAULT_LIMIT),
        taskCostUsd: RANKED_KEYWORDS_TASK_COST_USD,
        perResultCostUsd: RANKED_KEYWORDS_PER_RESULT_COST_USD,
        dataForSeoConfigured: dataForSeoConfigured(),
      });
    } catch (err) {
      if (err instanceof DataForSeoNotConfiguredError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof DiscoveryFailedError) {
        res.status(502).json({ error: err.message });
        return;
      }
      if (err instanceof Error && err.message === "Competitor not found") {
        res.status(404).json({ error: err.message });
        return;
      }
      req.log.error({ err }, "Failed to discover competitor keywords");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── Competitor strategy notes & instructions ──────────────────────────────────

router.get(
  "/websites/:websiteId/competitors/:competitorId/strategy-notes",
  requireAuth,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const competitorId = Number(req.params.competitorId);

      const row = await db.query.competitorStrategyNotesTable.findFirst({
        where: and(
          eq(competitorStrategyNotesTable.websiteId, websiteId),
          eq(competitorStrategyNotesTable.competitorId, competitorId),
        ),
      });

      // Resolve assignee name if present
      let assignedToName: string | null = null;
      let assignedToEmail: string | null = null;
      if (row?.assignedToUserId) {
        const user = await db.query.usersTable.findFirst({
          where: eq(usersTable.id, row.assignedToUserId),
        });
        assignedToName = user?.name ?? null;
        assignedToEmail = user?.email ?? null;
      }

      res.json({
        competitorId,
        websiteId,
        notes: row?.notes ?? null,
        instructions: row?.instructions ?? null,
        assignedToUserId: row?.assignedToUserId ?? null,
        assignedToName,
        assignedToEmail,
        updatedAt: row?.updatedAt.toISOString() ?? null,
      });
    } catch (err) {
      req.log.error({ err }, "Failed to get competitor strategy notes");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

const UpsertCompetitorStrategyNoteBody = z.object({
  notes: z.string().nullable().optional(),
  instructions: z.string().nullable().optional(),
  assignedToUserId: z.number().int().nullable().optional(),
});

router.put(
  "/websites/:websiteId/competitors/:competitorId/strategy-notes",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const competitorId = Number(req.params.competitorId);

      const competitor = await db.query.websiteCompetitorsTable.findFirst({
        where: and(
          eq(websiteCompetitorsTable.id, competitorId),
          eq(websiteCompetitorsTable.websiteId, websiteId),
        ),
      });
      if (!competitor) {
        res.status(404).json({ error: "Competitor not found" });
        return;
      }

      const parsed = UpsertCompetitorStrategyNoteBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
        return;
      }

      await db
        .insert(competitorStrategyNotesTable)
        .values({
          websiteId,
          competitorId,
          notes: parsed.data.notes ?? null,
          instructions: parsed.data.instructions ?? null,
          assignedToUserId: parsed.data.assignedToUserId ?? null,
          updatedByUserId: req.userId ?? null,
        })
        .onConflictDoUpdate({
          target: competitorStrategyNotesTable.competitorId,
          set: {
            notes: parsed.data.notes ?? null,
            instructions: parsed.data.instructions ?? null,
            assignedToUserId: parsed.data.assignedToUserId ?? null,
            updatedByUserId: req.userId ?? null,
            updatedAt: new Date(),
          },
        });

      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "competitor.strategy_notes_update",
        entityType: "website",
        entityId: websiteId,
        summary: `Updated strategy notes for competitor ${competitor.domain}`,
        metadata: { competitorId, domain: competitor.domain },
      });

      // Return the saved row with resolved assignee
      let assignedToName: string | null = null;
      let assignedToEmail: string | null = null;
      if (parsed.data.assignedToUserId) {
        const user = await db.query.usersTable.findFirst({
          where: eq(usersTable.id, parsed.data.assignedToUserId),
        });
        assignedToName = user?.name ?? null;
        assignedToEmail = user?.email ?? null;
      }

      res.json({
        competitorId,
        websiteId,
        notes: parsed.data.notes ?? null,
        instructions: parsed.data.instructions ?? null,
        assignedToUserId: parsed.data.assignedToUserId ?? null,
        assignedToName,
        assignedToEmail,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      req.log.error({ err }, "Failed to update competitor strategy notes");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

function formatSerpRun(r: NonNullable<Awaited<ReturnType<typeof latestSerpRun>>>) {
  return {
    id: r.id,
    websiteId: r.websiteId,
    model: r.model,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    costUsd: Number(r.costUsd),
    triggeredBy: r.triggeredBy,
    contextSummary: r.contextSummary ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

function formatStepCompletion(c: SerpRecommendationStepCompletion) {
  return {
    id: c.id,
    websiteId: c.websiteId,
    recommendationId: c.recommendationId,
    keyword: c.keyword,
    stepIndex: c.stepIndex,
    stepText: c.stepText,
    actionType: (c.actionType as "create" | "update" | null) ?? null,
    completed: true,
    completedBy: c.completedBy ?? null,
    completedAt: c.completedAt.toISOString(),
  };
}

function formatRecommendation(
  r: Awaited<ReturnType<typeof listSerpRecommendations>>[number],
  completionsByRecStep: Map<string, SerpRecommendationStepCompletion>,
) {
  const actionPlan = (r.actionPlan ?? []).map((step, idx) => {
    const completion = completionsByRecStep.get(`${r.id}:${idx}`);
    return {
      step: step.step,
      detail: step.detail,
      expectedImpact: step.expectedImpact,
      actionType: resolveActionType(step),
      completed: !!completion,
      completedBy: completion?.completedBy ?? null,
      completedAt: completion?.completedAt.toISOString() ?? null,
    };
  });
  return {
    id: r.id,
    websiteId: r.websiteId,
    keywordId: r.keywordId,
    keyword: r.keyword,
    ourPosition: r.ourPosition,
    targetCompetitorDomain: r.targetCompetitorDomain,
    targetCompetitorPosition: r.targetCompetitorPosition,
    targetPageUrl: r.targetPageUrl,
    suggestedTitle: r.suggestedTitle,
    priority: r.priority,
    summary: r.summary,
    actionPlan,
    createdAt: r.createdAt.toISOString(),
  };
}

// Load step check-offs for a batch of recommendations, keyed `${recId}:${stepIndex}`.
async function loadCompletionsByRecStep(
  recommendationIds: number[],
): Promise<Map<string, SerpRecommendationStepCompletion>> {
  const map = new Map<string, SerpRecommendationStepCompletion>();
  if (recommendationIds.length === 0) return map;
  const rows = await db
    .select()
    .from(serpRecommendationStepCompletionsTable)
    .where(
      inArray(
        serpRecommendationStepCompletionsTable.recommendationId,
        recommendationIds,
      ),
    );
  for (const c of rows) {
    if (c.recommendationId != null) {
      map.set(`${c.recommendationId}:${c.stepIndex}`, c);
    }
  }
  return map;
}

router.get("/websites/:websiteId/serp-recommendations", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const website = await findWebsite(websiteId);
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    const [recommendations, run] = await Promise.all([
      listSerpRecommendations(websiteId),
      latestSerpRun(websiteId),
    ]);
    const completions = await loadCompletionsByRecStep(
      recommendations.map((r) => r.id),
    );
    res.json({
      recommendations: recommendations.map((r) => formatRecommendation(r, completions)),
      run: run ? formatSerpRun(run) : null,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to list SERP recommendations");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post(
  "/websites/:websiteId/serp-recommendations/generate",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const website = await findWebsite(websiteId);
      if (!website) {
        res.status(404).json({ error: "Website not found" });
        return;
      }
      const force = req.body?.force === true;
      // Cost control: forcing a fresh live Claude generation (bypassing the
      // 6h cache) is admin-only. Cache-respecting requests are open to analysts.
      if (force && req.userRole !== "admin") {
        res.status(403).json({ error: "Admin access required to force a fresh generation" });
        return;
      }
      const result = await generateSerpRecommendations(websiteId, "manual", force);
      const completions = await loadCompletionsByRecStep(
        result.recommendations.map((r) => r.id),
      );
      res.json({
        recommendations: result.recommendations.map((r) =>
          formatRecommendation(r, completions),
        ),
        run: result.run ? formatSerpRun(result.run) : null,
        cached: result.cached,
      });
    } catch (err) {
      if (err instanceof NoSerpDataError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof GenerationInProgressError) {
        res.status(409).json({ error: err.message });
        return;
      }
      req.log.error({ err }, "Failed to generate SERP recommendations");
      res.status(500).json({ error: "Failed to generate recommendations. Please try again." });
    }
  },
);

// Mark an action-plan step complete. Snapshots the keyword + step text so the
// completion (and Reports "Completed Work") survives a later regeneration.
router.post(
  "/websites/:websiteId/serp-recommendations/:recommendationId/steps/:stepIndex/complete",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const recommendationId = Number(req.params.recommendationId);
      const stepIndex = Number(req.params.stepIndex);
      if (
        Number.isNaN(websiteId) ||
        Number.isNaN(recommendationId) ||
        !Number.isInteger(stepIndex) ||
        stepIndex < 0
      ) {
        res.status(400).json({ error: "Invalid parameters" });
        return;
      }

      const rec = await db.query.serpRecommendationsTable.findFirst({
        where: and(
          eq(serpRecommendationsTable.id, recommendationId),
          eq(serpRecommendationsTable.websiteId, websiteId),
        ),
      });
      if (!rec) {
        res.status(404).json({ error: "Recommendation not found" });
        return;
      }
      const step = (rec.actionPlan ?? [])[stepIndex];
      if (!step) {
        res.status(404).json({ error: "Action step not found" });
        return;
      }

      const actionType = resolveActionType(step);
      const completedBy = req.userEmail ?? null;
      const now = new Date();
      const [row] = await db
        .insert(serpRecommendationStepCompletionsTable)
        .values({
          websiteId,
          recommendationId,
          keyword: rec.keyword,
          stepIndex,
          stepText: step.step,
          actionType,
          completedBy,
          completedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            serpRecommendationStepCompletionsTable.recommendationId,
            serpRecommendationStepCompletionsTable.stepIndex,
          ],
          set: { completedBy, completedAt: now, stepText: step.step, actionType },
        })
        .returning();

      await writeAuditLog({
        entityType: "data_source",
        entityId: String(websiteId),
        action: "recommendation_step_completed",
        actorEmail: req.userEmail,
        summary: `Completed "${actionType}" step for "${rec.keyword}"`,
      }).catch(() => {});

      res.json(formatStepCompletion(row));
    } catch (err) {
      req.log.error({ err }, "Failed to complete recommendation step");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

router.delete(
  "/websites/:websiteId/serp-recommendations/:recommendationId/steps/:stepIndex/complete",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const recommendationId = Number(req.params.recommendationId);
      const stepIndex = Number(req.params.stepIndex);
      if (
        Number.isNaN(websiteId) ||
        Number.isNaN(recommendationId) ||
        !Number.isInteger(stepIndex) ||
        stepIndex < 0
      ) {
        res.status(400).json({ error: "Invalid parameters" });
        return;
      }

      const rec = await db.query.serpRecommendationsTable.findFirst({
        where: and(
          eq(serpRecommendationsTable.id, recommendationId),
          eq(serpRecommendationsTable.websiteId, websiteId),
        ),
      });
      if (!rec) {
        res.status(404).json({ error: "Recommendation not found" });
        return;
      }

      await db
        .delete(serpRecommendationStepCompletionsTable)
        .where(
          and(
            eq(
              serpRecommendationStepCompletionsTable.websiteId,
              websiteId,
            ),
            eq(serpRecommendationStepCompletionsTable.recommendationId, recommendationId),
            eq(serpRecommendationStepCompletionsTable.stepIndex, stepIndex),
          ),
        );
      res.status(204).end();
    } catch (err) {
      req.log.error({ err }, "Failed to clear recommendation step completion");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

router.post("/serp-tracking/run", requireAuth, requireAnalyst, async (req, res) => {
  if (!dataForSeoConfigured() && !simulatedDataEnabled()) {
    res.status(400).json({ error: SIMULATED_DISABLED_MESSAGE });
    return;
  }
  const actorUserId = req.userId ?? null;
  const actorEmail = req.userEmail ?? null;
  // Respond immediately — the scan can take minutes with many keywords.
  res.status(202).json({
    sitesTracked: 0,
    snapshotsWritten: 0,
    queries: 0,
    costUsd: 0,
    message: "Scan started in background. Results will appear shortly.",
  });
  // Fire-and-forget in the background.
  setImmediate(() => {
    runSerpTracking({ force: true, actorUserId, actorEmail, triggeredBy: "manual" }).catch(
      (err) => req.log.error({ err }, "Background SERP tracking run failed"),
    );
  });
});

router.post(
  "/websites/:websiteId/serp-tracking/run",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    const websiteId = Number(req.params.websiteId);
    const website = await findWebsite(websiteId);
    if (!website) {
      res.status(404).json({ error: "Website not found" });
      return;
    }
    if (!dataForSeoConfigured() && !simulatedDataEnabled()) {
      res.status(400).json({ error: SIMULATED_DISABLED_MESSAGE });
      return;
    }
    const actorUserId = req.userId ?? null;
    const actorEmail = req.userEmail ?? null;
    // Respond immediately — the scan can take minutes with many keywords.
    res.status(202).json({
      sitesTracked: 0,
      snapshotsWritten: 0,
      queries: 0,
      costUsd: 0,
      message: "Scan started in background. Results will appear shortly.",
    });
    // Fire-and-forget in the background.
    setImmediate(() => {
      runSerpTrackingForSite(websiteId, { actorUserId, actorEmail, triggeredBy: "manual_site" }).catch(
        (err) => req.log.error({ err }, "Background single-site SERP scan failed"),
      );
    });
  },
);

// ── Focus Keywords ────────────────────────────────────────────────────────────

router.get("/websites/:websiteId/focus-keywords", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const rows = await listPageFocusKeywords(websiteId);
    res.json(
      rows.map((fk) => ({
        id: fk.id,
        websiteId: fk.websiteId,
        url: fk.url,
        focusKeyword: fk.focusKeyword,
        note: fk.note ?? null,
        source: fk.source,
        updatedAt: fk.updatedAt.toISOString(),
      })),
    );
  } catch (err) {
    req.log.error({ err }, "Failed to list page focus keywords");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put(
  "/websites/:websiteId/focus-keywords",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const website = await findWebsite(websiteId);
      if (!website) {
        res.status(404).json({ error: "Website not found" });
        return;
      }
      const parsed = z
        .object({
          url: z.string().min(1),
          focusKeyword: z.string(),
          note: z.string().nullable().optional(),
          source: z.enum(["manual", "promoted"]).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
        return;
      }
      const { url, focusKeyword, source = "manual" } = parsed.data;
      const row = await setPageFocusKeyword(websiteId, url, focusKeyword, source, req.userId ?? null);
      if (!row) {
        res.status(204).end();
        return;
      }
      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "competitor.focus_keyword_set",
        entityType: "website",
        entityId: websiteId,
        summary: `Set focus keyword "${focusKeyword}" for ${url} on ${website.domain}`,
        metadata: { url, focusKeyword, source },
      });
      res.json({
        id: row.id,
        websiteId: row.websiteId,
        url: row.url,
        focusKeyword: row.focusKeyword,
        note: row.note ?? null,
        source: row.source,
        updatedAt: row.updatedAt.toISOString(),
      });
    } catch (err) {
      req.log.error({ err }, "Failed to set page focus keyword");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── Recommendation decline ────────────────────────────────────────────────────

router.post(
  "/websites/:websiteId/serp-recommendations/:recommendationId/decline",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const recommendationId = Number(req.params.recommendationId);
      if (Number.isNaN(websiteId) || Number.isNaN(recommendationId)) {
        res.status(400).json({ error: "Invalid parameters" });
        return;
      }
      const parsed = z.object({ reason: z.string().min(1) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Reason is required" });
        return;
      }
      const rec = await db.query.serpRecommendationsTable.findFirst({
        where: and(
          eq(serpRecommendationsTable.id, recommendationId),
          eq(serpRecommendationsTable.websiteId, websiteId),
        ),
      });
      if (!rec) {
        res.status(404).json({ error: "Recommendation not found" });
        return;
      }
      const decline = await createDecline(
        websiteId,
        {
          keyword: rec.keyword,
          targetPageUrl: rec.targetPageUrl,
          suggestedTitle: rec.suggestedTitle,
          summary: rec.summary,
        },
        parsed.data.reason,
        req.userEmail ?? null,
        recommendationId,
      );
      await writeAuditLog({
        actorUserId: req.userId ?? null,
        actorEmail: req.userEmail ?? null,
        action: "competitor.recommendation_declined",
        entityType: "website",
        entityId: websiteId,
        summary: `Declined recommendation for "${rec.keyword}": ${parsed.data.reason}`,
        metadata: { keyword: rec.keyword, reason: parsed.data.reason },
      });
      res.status(201).json({
        id: decline.id,
        websiteId: decline.websiteId,
        keyword: decline.keyword,
        targetPageUrl: decline.targetPageUrl ?? null,
        suggestedTitle: decline.suggestedTitle ?? null,
        summary: decline.summary ?? null,
        reason: decline.reason,
        declinedBy: decline.declinedBy ?? null,
        declinedAt: decline.declinedAt.toISOString(),
      });
    } catch (err) {
      req.log.error({ err }, "Failed to decline SERP recommendation");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── Update recommendation target URL ─────────────────────────────────────────

router.post(
  "/websites/:websiteId/serp-recommendations/:recommendationId/update-url",
  requireAuth,
  requireAnalyst,
  async (req, res) => {
    try {
      const websiteId = Number(req.params.websiteId);
      const recommendationId = Number(req.params.recommendationId);
      if (Number.isNaN(websiteId) || Number.isNaN(recommendationId)) {
        res.status(400).json({ error: "Invalid parameters" });
        return;
      }
      const parsed = z
        .object({
          targetPageUrl: z.string().nullable(),
          suggestedTitle: z.string().nullable().optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid request", details: parsed.error.issues });
        return;
      }
      const ok = await updateRecommendationUrl(
        websiteId,
        recommendationId,
        parsed.data.targetPageUrl,
        parsed.data.suggestedTitle,
      );
      if (!ok) {
        res.status(404).json({ error: "Recommendation not found" });
        return;
      }
      const rec = await db.query.serpRecommendationsTable.findFirst({
        where: and(
          eq(serpRecommendationsTable.id, recommendationId),
          eq(serpRecommendationsTable.websiteId, websiteId),
        ),
      });
      if (!rec) {
        res.status(404).json({ error: "Recommendation not found" });
        return;
      }
      const completions = await loadCompletionsByRecStep([recommendationId]);
      res.json(formatRecommendation(rec, completions));
    } catch (err) {
      req.log.error({ err }, "Failed to update recommendation URL");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ── Declines list + strategy notes ───────────────────────────────────────────

router.get("/websites/:websiteId/serp-declines", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const declines = await listDeclines(websiteId);
    res.json(
      declines.map((d) => ({
        id: d.id,
        websiteId: d.websiteId,
        keyword: d.keyword,
        targetPageUrl: d.targetPageUrl ?? null,
        suggestedTitle: d.suggestedTitle ?? null,
        summary: d.summary ?? null,
        reason: d.reason,
        declinedBy: d.declinedBy ?? null,
        declinedAt: d.declinedAt.toISOString(),
      })),
    );
  } catch (err) {
    req.log.error({ err }, "Failed to list SERP declines");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/websites/:websiteId/serp-strategy-notes", requireAuth, async (req, res) => {
  try {
    const websiteId = Number(req.params.websiteId);
    const markdown = await buildStrategyNotesMarkdown(websiteId);
    res.json({ markdown });
  } catch (err) {
    req.log.error({ err }, "Failed to build SERP strategy notes");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
