import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
// Use the v3 zod API (same installed zod@3.25.76 package the repo uses via
// `zod/v4`); the MCP SDK consumes v3-style ZodRawShape for tool inputSchema.
import { z } from "zod";
import {
  db,
  websitesTable,
  connectionsTable,
  websiteSearchSurfacesTable,
  websiteDailyMetricsTable,
  websiteTopQueriesTable,
  websiteBreakdownsTable,
  syncJobsTable,
  dataSourceSettingsTable,
  socialPostsTable,
  aiDigestsTable,
  merchantProductsTable,
  type User,
} from "@workspace/db";
import { and, desc, eq } from "drizzle-orm";
import {
  computePortfolioSummary,
  computeMovers,
  computeSearchSurfaces,
} from "../aggregations";
import { listInsights } from "../aiService";
import { getShareOfVoice, getCompetitorMovements } from "../serpService";
import { getTechnicalHealth } from "../technicalSeoService";
import { getAiVisibility } from "../aiVisibilityService";
import { getPostAttribution, type AttributionPeriod } from "../attributionService";
import { getAnnotations, type AnnotationPeriod } from "../annotationService";
import {
  getPaidPerformance,
  getWebsitePaidPerformance,
  getCallConversions,
  type PaidPeriod,
} from "../paidChannelsService";
import { writeAuditLog } from "../auditLog";

function json(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function errorResult(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

async function resolveWebsite(args: { websiteId?: number; domain?: string }) {
  if (args.websiteId != null) {
    return db.query.websitesTable.findFirst({ where: eq(websitesTable.id, args.websiteId) });
  }
  if (args.domain) {
    return db.query.websitesTable.findFirst({ where: eq(websitesTable.domain, args.domain) });
  }
  return undefined;
}

/**
 * Build a per-user MCP server instance. Every tool is READ-ONLY and scoped to
 * data the signed-in Tigon user can already see in the web app. Each tool call
 * is audit-logged (best-effort) under entityType "mcp" so it is filterable and
 * does not pollite other audit views.
 */
export function createMcpServer(user: User): McpServer {
  const server = new McpServer(
    { name: "tigon-nexus", version: "1.0.0" },
    {
      instructions:
        "TIGON Nexus marketing intelligence for Tigon Golf Carts. All tools are read-only. " +
        "Use get_portfolio_summary for a high-level overview, list_websites to find sites, and the " +
        "per-website tools (detail/metrics/queries/breakdowns) for deep dives. Use list_opportunities " +
        "to surface SEO gaps across the fleet, compare_websites to benchmark sites against each other, " +
        "and get_merchant_status for Google Merchant Center feed health. Use get_technical_issues for a " +
        "site's technical SEO health (Core Web Vitals, crawl findings, structured data, technical score). " +
        "Use get_ai_visibility for how visible a site is to AI assistants (AI crawler activity by bot, " +
        "AI Overview citation rate, robots.txt/llms.txt audit, and the AI Visibility Score). " +
        "Use get_post_attribution for UTM-attributed social ROI (sessions/conversions/revenue by platform, " +
        "top posts, and per-campaign rollups) to compare publishing channels. " +
        "Use get_paid_performance for paid-ad spend/ROAS across Google Ads & Microsoft Advertising (portfolio " +
        "or per-site with a blended paid+organic wasted-spend view), and get_call_conversions for tracked " +
        "phone-call conversions by source. " +
        "Use get_annotations for the change-log timeline (manual events plus auto-logged Google algorithm " +
        "updates, discoveries, and connection changes) to attribute traffic shifts to known events. " +
        "Reference domains by their exact domain string or numeric websiteId.",
    },
  );

  function registerReadTool(
    name: string,
    config: { title: string; description: string; inputSchema?: z.ZodRawShape },
    // Args are validated against inputSchema by the SDK before this runs; typed
    // loosely here to keep the shared wrapper free of per-tool generics.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler: (args: any) => Promise<CallToolResult>,
  ) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const wrapped = async (args: any): Promise<CallToolResult> => {
      // Audit every tool call with the actor, tool name, parameters, and (via the
      // audit row's own createdAt) a timestamp. Params are truncated to stay bounded.
      let params: unknown = args;
      try {
        const serialized = JSON.stringify(args ?? {});
        params = serialized.length > 2000 ? `${serialized.slice(0, 2000)}…` : JSON.parse(serialized);
      } catch {
        params = "[unserializable]";
      }
      writeAuditLog({
        actorUserId: user.id,
        actorEmail: user.email,
        action: "mcp.tool_call",
        entityType: "mcp",
        entityId: name,
        summary: `MCP tool "${name}" called`,
        metadata: { tool: name, params },
      }).catch(() => {});
      try {
        return await handler(args);
      } catch {
        return errorResult(`Tool "${name}" failed to execute.`);
      }
    };

    server.registerTool(
      name,
      {
        title: config.title,
        description: config.description,
        inputSchema: config.inputSchema ?? {},
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      wrapped as any,
    );
  }

  // ── Portfolio-level tools ──────────────────────────────────────────────────

  registerReadTool(
    "get_portfolio_summary",
    {
      title: "Get portfolio summary",
      description:
        "Portfolio-wide KPIs across all websites: total clicks/impressions/sessions (7d), average CTR & position, period-over-period change, status breakdown, and active connections.",
    },
    async () => {
      const [websites, connections] = await Promise.all([
        db.select().from(websitesTable),
        db.select().from(connectionsTable),
      ]);
      return json(computePortfolioSummary(websites, connections));
    },
  );

  registerReadTool(
    "get_portfolio_movers",
    {
      title: "Get portfolio movers",
      description:
        "Top 5 gaining and top 5 declining websites by 7-day click change, to surface what is trending up or down across the fleet.",
    },
    async () => {
      const websites = await db.select().from(websitesTable);
      return json(computeMovers(websites));
    },
  );

  registerReadTool(
    "get_search_surfaces",
    {
      title: "Get search surface breakdown",
      description:
        "Portfolio-wide performance split by Google search surface (web, image, AI Overview, shopping, video): clicks, impressions, CTR, average position, and AI Overview presence.",
    },
    async () => {
      const rows = await db.select().from(websiteSearchSurfacesTable);
      return json({ surfaces: computeSearchSurfaces(rows) });
    },
  );

  // ── Website discovery & detail ─────────────────────────────────────────────

  registerReadTool(
    "list_websites",
    {
      title: "List websites",
      description:
        "List websites in the portfolio with optional filtering. Returns summarized rows (domain, health, 7d clicks/impressions, CTR, position, change, status, starred).",
      inputSchema: {
        search: z.string().optional().describe("Case-insensitive substring match on domain or display name"),
        starredOnly: z.boolean().optional().describe("Only return starred websites"),
        status: z
          .enum(["synced", "syncing", "error", "pending", "new"])
          .optional()
          .describe("Filter by data status"),
        limit: z.number().int().min(1).max(200).optional().describe("Max rows (default 50)"),
      },
    },
    async (args) => {
      const all = await db.select().from(websitesTable);
      const search = args.search?.toLowerCase();
      let rows = all.filter((w) => {
        if (args.starredOnly && !w.starred) return false;
        if (args.status && w.dataStatus !== args.status) return false;
        if (search) {
          const hay = `${w.domain} ${w.displayName ?? ""}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });
      rows = rows.sort((a, b) => b.clicks7d - a.clicks7d).slice(0, args.limit ?? 50);
      return json({
        count: rows.length,
        websites: rows.map((w) => ({
          id: w.id,
          domain: w.domain,
          displayName: w.displayName,
          healthScore: w.healthScore,
          status: w.dataStatus,
          starred: w.starred,
          clicks7d: w.clicks7d,
          impressions7d: w.impressions7d,
          ctr7d: w.impressions7d > 0 ? (w.clicks7d / w.impressions7d) * 100 : 0,
          avgPosition7d: Number(w.avgPosition7d),
          clicksChange: Number(w.clicksChange),
        })),
      });
    },
  );

  registerReadTool(
    "get_website_detail",
    {
      title: "Get website detail",
      description:
        "Full detail for a single website (by numeric websiteId or exact domain): metrics, health, connection identifiers, and computed opportunity flags (striking distance, low CTR, traffic drop).",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
      },
    },
    async (args) => {
      const w = await resolveWebsite(args);
      if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");

      const ctr7d = w.impressions7d > 0 ? (w.clicks7d / w.impressions7d) * 100 : 0;
      const flags: string[] = [];
      if (Number(w.avgPosition7d) >= 11 && Number(w.avgPosition7d) <= 20) flags.push("striking_distance");
      if (ctr7d < 1 && w.impressions7d > 500) flags.push("low_ctr");
      if (Number(w.clicksChange) <= -20) flags.push("traffic_drop");

      return json({
        id: w.id,
        domain: w.domain,
        displayName: w.displayName,
        healthScore: w.healthScore,
        status: w.dataStatus,
        starred: w.starred,
        tags: w.tags,
        clicks7d: w.clicks7d,
        impressions7d: w.impressions7d,
        sessions7d: w.sessions7d,
        ctr7d,
        avgPosition7d: Number(w.avgPosition7d),
        clicksChange: Number(w.clicksChange),
        impressionsChange: Number(w.impressionsChange),
        opportunityFlags: flags,
        lastSynced: w.lastSynced,
      });
    },
  );

  registerReadTool(
    "get_website_metrics",
    {
      title: "Get website daily metrics",
      description:
        "Daily metric time series (clicks, impressions, CTR, position, sessions) for a website over the most recent N days.",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
        days: z.number().int().min(1).max(90).optional().describe("Days of history (default 28)"),
      },
    },
    async (args) => {
      const w = await resolveWebsite(args);
      if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");
      const rows = await db
        .select()
        .from(websiteDailyMetricsTable)
        .where(eq(websiteDailyMetricsTable.websiteId, w.id))
        .orderBy(desc(websiteDailyMetricsTable.date))
        .limit(args.days ?? 28);
      return json({
        domain: w.domain,
        days: rows.length,
        metrics: rows
          .slice()
          .reverse()
          .map((m) => ({
            date: m.date,
            source: m.source,
            clicks: m.clicks,
            impressions: m.impressions,
            ctr: Number(m.ctr),
            avgPosition: Number(m.avgPosition),
            sessions: m.sessions,
          })),
      });
    },
  );

  registerReadTool(
    "get_top_queries",
    {
      title: "Get top search queries",
      description:
        "Top organic search queries for a website by clicks, including impressions, CTR, average position, and trend.",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional().describe("Max queries (default 25)"),
      },
    },
    async (args) => {
      const w = await resolveWebsite(args);
      if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");
      const rows = await db
        .select()
        .from(websiteTopQueriesTable)
        .where(eq(websiteTopQueriesTable.websiteId, w.id))
        .orderBy(desc(websiteTopQueriesTable.clicks))
        .limit(args.limit ?? 25);
      return json({
        domain: w.domain,
        count: rows.length,
        queries: rows.map((q) => ({
          query: q.query,
          clicks: q.clicks,
          impressions: q.impressions,
          ctr: Number(q.ctr),
          position: Number(q.position),
          trend: q.trend,
        })),
      });
    },
  );

  registerReadTool(
    "get_website_breakdowns",
    {
      title: "Get website breakdowns",
      description:
        "Dimensional breakdowns for a website: traffic_source, top_page, country, and device. Optionally filter to a single dimension.",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
        dimension: z
          .enum(["traffic_source", "top_page", "country", "device"])
          .optional()
          .describe("Limit to a single dimension"),
      },
    },
    async (args) => {
      const w = await resolveWebsite(args);
      if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");
      const conds = [eq(websiteBreakdownsTable.websiteId, w.id)];
      if (args.dimension) conds.push(eq(websiteBreakdownsTable.dimension, args.dimension));
      const rows = await db
        .select()
        .from(websiteBreakdownsTable)
        .where(and(...conds));
      const grouped: Record<string, unknown[]> = {};
      for (const r of rows) {
        (grouped[r.dimension] ??= []).push({
          label: r.label,
          clicks: r.clicks,
          impressions: r.impressions,
          ctr: r.ctr != null ? Number(r.ctr) : null,
          position: r.position != null ? Number(r.position) : null,
          sessions: r.sessions,
          percentage: r.percentage != null ? Number(r.percentage) : null,
        });
      }
      return json({ domain: w.domain, breakdowns: grouped });
    },
  );

  registerReadTool(
    "compare_websites",
    {
      title: "Compare websites",
      description:
        "Compare 2–10 websites side by side on core 7-day metrics (clicks, impressions, CTR, avg position, sessions, click change, health). Reference each site by numeric websiteId or exact domain.",
      inputSchema: {
        websiteIds: z.array(z.number().int()).optional().describe("Numeric website ids to compare"),
        domains: z.array(z.string()).optional().describe("Exact domains to compare"),
      },
    },
    async (args) => {
      const ids: number[] = args.websiteIds ?? [];
      const domains: string[] = args.domains ?? [];
      if (ids.length + domains.length < 2) {
        return errorResult("Provide at least 2 websites (via websiteIds and/or domains) to compare.");
      }
      if (ids.length + domains.length > 10) {
        return errorResult("Compare at most 10 websites at a time.");
      }
      const all = await db.select().from(websitesTable);
      const byId = new Map(all.map((w) => [w.id, w]));
      const byDomain = new Map(all.map((w) => [w.domain, w]));
      const picked = [
        ...ids.map((id) => byId.get(id)),
        ...domains.map((d) => byDomain.get(d)),
      ].filter((w): w is NonNullable<typeof w> => w != null);
      if (picked.length < 2) {
        return errorResult("Fewer than 2 of the requested websites were found.");
      }
      return json({
        count: picked.length,
        websites: picked.map((w) => ({
          id: w.id,
          domain: w.domain,
          displayName: w.displayName,
          healthScore: w.healthScore,
          clicks7d: w.clicks7d,
          impressions7d: w.impressions7d,
          ctr7d: w.impressions7d > 0 ? (w.clicks7d / w.impressions7d) * 100 : 0,
          avgPosition7d: Number(w.avgPosition7d),
          sessions7d: w.sessions7d,
          clicksChange: Number(w.clicksChange),
          impressionsChange: Number(w.impressionsChange),
        })),
      });
    },
  );

  registerReadTool(
    "list_opportunities",
    {
      title: "List portfolio opportunities",
      description:
        "Scan the whole portfolio for SEO opportunity/gap flags and return the affected sites: striking_distance (avg position 11–20), low_ctr (CTR <1% with >500 impressions), and traffic_drop (clicks change ≤ -20%). Optionally filter to one flag type.",
      inputSchema: {
        type: z
          .enum(["striking_distance", "low_ctr", "traffic_drop"])
          .optional()
          .describe("Limit to a single opportunity type"),
        limit: z.number().int().min(1).max(200).optional().describe("Max sites per type (default 50)"),
      },
    },
    async (args) => {
      const all = await db.select().from(websitesTable);
      const limit = args.limit ?? 50;
      const flagged = all.map((w) => {
        const ctr7d = w.impressions7d > 0 ? (w.clicks7d / w.impressions7d) * 100 : 0;
        const flags: string[] = [];
        if (Number(w.avgPosition7d) >= 11 && Number(w.avgPosition7d) <= 20) flags.push("striking_distance");
        if (ctr7d < 1 && w.impressions7d > 500) flags.push("low_ctr");
        if (Number(w.clicksChange) <= -20) flags.push("traffic_drop");
        return { w, ctr7d, flags };
      });
      const build = (type: string) =>
        flagged
          .filter((f) => f.flags.includes(type))
          .slice(0, limit)
          .map((f) => ({
            id: f.w.id,
            domain: f.w.domain,
            clicks7d: f.w.clicks7d,
            impressions7d: f.w.impressions7d,
            ctr7d: f.ctr7d,
            avgPosition7d: Number(f.w.avgPosition7d),
            clicksChange: Number(f.w.clicksChange),
          }));
      const types = args.type
        ? [args.type]
        : ["striking_distance", "low_ctr", "traffic_drop"];
      const opportunities: Record<string, unknown[]> = {};
      for (const t of types) opportunities[t] = build(t);
      return json({ opportunities });
    },
  );

  // ── Operational tools ──────────────────────────────────────────────────────

  registerReadTool(
    "get_merchant_status",
    {
      title: "Get Merchant Center status",
      description:
        "Google Merchant Center product feed health: counts of approved/disapproved/pending products portfolio-wide (or for one site via websiteId/domain), plus the top disapproved products and their issues.",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional().describe("Max disapproved products to list (default 25)"),
      },
    },
    async (args) => {
      let websiteId: number | undefined;
      let scopeDomain: string | undefined;
      if (args.websiteId != null || args.domain) {
        const w = await resolveWebsite(args);
        if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");
        websiteId = w.id;
        scopeDomain = w.domain;
      }
      const rows = await db
        .select()
        .from(merchantProductsTable)
        .where(websiteId != null ? eq(merchantProductsTable.websiteId, websiteId) : undefined);
      const counts = { approved: 0, disapproved: 0, pending: 0 };
      for (const p of rows) counts[p.status] += 1;
      const disapproved = rows
        .filter((p) => p.status === "disapproved")
        .slice(0, args.limit ?? 25)
        .map((p) => ({
          websiteId: p.websiteId,
          productId: p.productId,
          title: p.title,
          issue: p.issue,
          price: p.price != null ? Number(p.price) : null,
          clicks7d: p.clicks7d,
          impressions7d: p.impressions7d,
        }));
      return json({
        scope: scopeDomain ?? "portfolio",
        totalProducts: rows.length,
        counts,
        disapprovedProducts: disapproved,
      });
    },
  );

  registerReadTool(
    "list_connections",
    {
      title: "List platform connections",
      description:
        "Status of each connected data platform (GSC, GA4, Cloudflare, YouTube, Merchant Center, etc.). Never returns tokens or secrets — status and metadata only.",
    },
    async () => {
      const rows = await db.select().from(connectionsTable);
      return json({
        connections: rows.map((c) => ({
          id: c.id,
          platform: c.platform,
          accountName: c.accountName,
          status: c.status,
          propertyCount: c.propertyCount,
          lastSynced: c.lastSynced,
          errorMessage: c.errorMessage,
        })),
      });
    },
  );

  registerReadTool(
    "get_ai_insights",
    {
      title: "Get AI insights",
      description:
        "AI-generated SEO insights, either portfolio-wide or for a specific site. Each insight has a category (working/declining/gap/quick_win/trend), priority, summary, and action plan.",
      inputSchema: {
        scope: z.enum(["portfolio", "site"]).describe("Insight scope"),
        websiteId: z.number().int().optional().describe("Required when scope is 'site'"),
        status: z
          .enum(["active", "new", "done", "dismissed", "snoozed", "all"])
          .optional()
          .describe("Status filter (default active)"),
      },
    },
    async (args) => {
      if (args.scope === "site" && args.websiteId == null) {
        return errorResult("websiteId is required when scope is 'site'.");
      }
      const insights = await listInsights(
        args.scope,
        args.scope === "site" ? args.websiteId! : null,
        args.status ?? "active",
      );
      return json({
        count: insights.length,
        insights: insights.map((i) => ({
          id: i.id,
          category: i.category,
          priority: i.priority,
          title: i.title,
          summary: i.summary,
          expectedImpact: i.expectedImpact,
          status: i.status,
          websiteDomain: i.websiteDomain,
          actionPlan: i.actionPlan,
        })),
      });
    },
  );

  registerReadTool(
    "get_weekly_digest",
    {
      title: "Get weekly digest",
      description:
        "The most recent AI-curated weekly digest: a summary plus the top prioritized actions across the portfolio.",
    },
    async () => {
      const digest = await db
        .select()
        .from(aiDigestsTable)
        .orderBy(desc(aiDigestsTable.weekOf))
        .limit(1);
      if (digest.length === 0) return json({ digest: null });
      const d = digest[0];
      return json({
        digest: {
          weekOf: d.weekOf,
          summary: d.summary,
          topActions: d.topActions,
          createdAt: d.createdAt,
        },
      });
    },
  );

  registerReadTool(
    "get_sync_status",
    {
      title: "Get sync status",
      description:
        "Recent sync job history and per-data-source settings (sync frequency, enabled state, API quota meters, last sync time).",
    },
    async () => {
      const [jobs, sources] = await Promise.all([
        db.select().from(syncJobsTable).orderBy(desc(syncJobsTable.startedAt)).limit(20),
        db.select().from(dataSourceSettingsTable),
      ]);
      return json({
        recentJobs: jobs.map((j) => ({
          id: j.id,
          source: j.source,
          status: j.status,
          progress: j.progress,
          propertiesSynced: j.propertiesSynced,
          newPropertiesFound: j.newPropertiesFound,
          errorMessage: j.errorMessage,
          startedAt: j.startedAt,
          completedAt: j.completedAt,
        })),
        dataSources: sources.map((s) => ({
          source: s.source,
          label: s.label,
          syncFrequency: s.syncFrequency,
          enabled: s.enabled,
          lastSyncAt: s.lastSyncAt,
          quotaUsed: s.quotaUsed,
          quotaLimit: s.quotaLimit,
        })),
      });
    },
  );

  registerReadTool(
    "list_social_posts",
    {
      title: "List social posts",
      description:
        "Social publishing posts with their workflow status (draft/approved/scheduled/published/failed), schedule, and brand association.",
      inputSchema: {
        status: z
          .enum(["draft", "approved", "scheduled", "published", "failed"])
          .optional()
          .describe("Filter by post status"),
        limit: z.number().int().min(1).max(100).optional().describe("Max posts (default 25)"),
      },
    },
    async (args) => {
      const conds = args.status ? [eq(socialPostsTable.status, args.status)] : [];
      const rows = await db
        .select()
        .from(socialPostsTable)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(socialPostsTable.createdAt))
        .limit(args.limit ?? 25);
      return json({
        count: rows.length,
        posts: rows.map((p) => ({
          id: p.id,
          title: p.title,
          status: p.status,
          websiteId: p.websiteId,
          scheduledFor: p.scheduledFor,
          publishedAt: p.publishedAt,
          createdAt: p.createdAt,
        })),
      });
    },
  );

  // ── Competitors & Share of Voice ───────────────────────────────────────────

  registerReadTool(
    "get_share_of_voice",
    {
      title: "Get share of voice",
      description:
        "Share-of-voice leaderboard for a tracked website (by websiteId or exact domain): for each tracked priority keyword, the % we and each named competitor rank in the top 10, at the latest snapshot, plus the trend over time.",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
      },
    },
    async (args) => {
      const w = await resolveWebsite(args);
      if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");
      const sov = await getShareOfVoice(w.id);
      if (!sov) return errorResult("Website not found.");
      return json(sov);
    },
  );

  registerReadTool(
    "get_competitor_movements",
    {
      title: "Get competitor movements",
      description:
        "Keywords where a named competitor overtook us over the selected period (week or month) for a tracked website (by websiteId or exact domain): our previous/current position, who took the slot, and a per-competitor tally.",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
        period: z.enum(["week", "month"]).optional().describe("Comparison window (default week)"),
      },
    },
    async (args) => {
      const w = await resolveWebsite(args);
      if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");
      const movements = await getCompetitorMovements(w.id, args.period ?? "week");
      if (!movements) return errorResult("Website not found.");
      return json(movements);
    },
  );

  registerReadTool(
    "get_technical_issues",
    {
      title: "Get technical SEO issues",
      description:
        "Technical SEO health for a website (by websiteId or exact domain): the technical score, latest Core Web Vitals (LCP/INP/CLS per key page + mobile trend), crawl findings grouped by severity (broken links, redirect chains, missing/duplicate titles & meta, missing H1, noindex-with-traffic, orphan pages, oversized images), and structured-data validation results (Product/LocalBusiness/FAQ/Review/Breadcrumb/Organization).",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
      },
    },
    async (args) => {
      const w = await resolveWebsite(args);
      if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");
      const health = await getTechnicalHealth(w.id);
      if (!health) return errorResult("Website not found.");
      return json(health);
    },
  );

  registerReadTool(
    "get_ai_visibility",
    {
      title: "Get AI search visibility",
      description:
        "How visible a website (by websiteId or exact domain) is to AI assistants: the AI Visibility Score, AI crawler activity by bot over the last 7 days (GPTBot, ClaudeBot, Google-Extended, PerplexityBot, etc.) with a daily trend and top crawled pages, AI Overview citation rate (which priority keywords trigger an AI Overview and whether we are cited), and a robots.txt / llms.txt audit (blocked AI bots, missing llms.txt). 'invisible' means the site received zero AI crawler requests in the window.",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
      },
    },
    async (args) => {
      const w = await resolveWebsite(args);
      if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");
      const visibility = await getAiVisibility(w.id);
      if (!visibility) return errorResult("Website not found.");
      return json(visibility);
    },
  );

  registerReadTool(
    "get_post_attribution",
    {
      title: "Get social post attribution",
      description:
        "UTM attribution for published social posts: seeded sessions/conversions/revenue joined to posts via their utm parameters, over a period (7d/30d/90d/all). Returns portfolio totals plus breakdowns by platform (with conversion rate, revenue-per-post and revenue-per-session for cross-channel ROI comparison), top performing posts, and per-campaign rollups. Optionally filter to a single platform (meta/x/linkedin/youtube).",
      inputSchema: {
        period: z.enum(["7d", "30d", "90d", "all"]).optional(),
        platform: z.string().optional(),
      },
    },
    async (args) => {
      const period = (args?.period ?? "30d") as AttributionPeriod;
      const platform = args?.platform ? String(args.platform) : null;
      const report = await getPostAttribution({ period, platform });
      return json(report);
    },
  );

  registerReadTool(
    "get_paid_performance",
    {
      title: "Get paid channel performance",
      description:
        "Paid advertising performance across Google Ads & Microsoft Advertising over a period (7d/30d/90d/all). Without a domain, returns portfolio totals (spend, clicks, conversions, ROAS, CPA, call count), per-account rollups, top campaigns, and a spend/conversions trend. With a websiteId or exact domain, returns that site's campaigns plus a blended paid+organic keyword footprint that flags wasted spend on terms the site already ranks #1 for organically.",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
        period: z.enum(["7d", "30d", "90d", "all"]).optional(),
      },
    },
    async (args) => {
      const period = (args?.period ?? "30d") as PaidPeriod;
      if (args?.websiteId != null || args?.domain) {
        const w = await resolveWebsite(args);
        if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");
        const detail = await getWebsitePaidPerformance(w.id, period);
        return json(detail);
      }
      const portfolio = await getPaidPerformance({ period });
      return json(portfolio);
    },
  );

  registerReadTool(
    "get_call_conversions",
    {
      title: "Get call conversions",
      description:
        "Tracked phone-call conversions (CallRail) over a period (7d/30d/90d/all). Without a domain, returns portfolio call totals (calls, qualified, first-time callers, total value, avg duration), a breakdown by source, a daily trend, and recent calls. With a websiteId or exact domain, scopes the report to that site.",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
        period: z.enum(["7d", "30d", "90d", "all"]).optional(),
      },
    },
    async (args) => {
      const period = (args?.period ?? "30d") as PaidPeriod;
      let websiteId: number | undefined;
      if (args?.websiteId != null || args?.domain) {
        const w = await resolveWebsite(args);
        if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");
        websiteId = w.id;
      }
      const report = await getCallConversions({ period, websiteId });
      return json(report);
    },
  );

  registerReadTool(
    "get_annotations",
    {
      title: "Get change-log annotations",
      description:
        "Timeline of events correlated with traffic shifts over a period (7d/30d/90d/all). Includes manual annotations (redesigns, migrations, content pushes, campaigns), auto-logged Google algorithm updates, new-site discoveries, and connection changes. Without a domain, returns global/portfolio events only. With a websiteId or exact domain, returns that site's annotations plus all global events. Use it to attribute a traffic gain or drop to a known event.",
      inputSchema: {
        websiteId: z.number().int().optional(),
        domain: z.string().optional(),
        period: z.enum(["7d", "30d", "90d", "all"]).optional(),
      },
    },
    async (args) => {
      const period = (args?.period ?? "90d") as AnnotationPeriod;
      let websiteId: number | undefined;
      if (args?.websiteId != null || args?.domain) {
        const w = await resolveWebsite(args);
        if (!w) return errorResult("Website not found. Provide a valid websiteId or domain.");
        websiteId = w.id;
      }
      const items = await getAnnotations({ websiteId: websiteId ?? null, period });
      return json({ annotations: items });
    },
  );

  // ── Prompts ────────────────────────────────────────────────────────────────

  server.registerPrompt(
    "portfolio_health_review",
    {
      title: "Portfolio health review",
      description: "Guide a structured review of overall portfolio health and priorities.",
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              "Review the Tigon Golf Carts website portfolio. First call get_portfolio_summary and " +
              "get_portfolio_movers, then get_search_surfaces. Summarize overall health, call out the " +
              "biggest gainers and decliners, flag any concerning trends, and recommend the top 3 " +
              "priorities for this week.",
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "website_deep_dive",
    {
      title: "Website deep dive",
      description: "Deep dive into a single website's SEO performance.",
      argsSchema: { domain: z.string().describe("The website domain to analyze") },
    },
    ({ domain }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Do a deep dive on the website "${domain}". Call get_website_detail, get_website_metrics, ` +
              `get_top_queries, and get_website_breakdowns for it, plus get_ai_insights with scope "site". ` +
              "Identify what is working, what is declining, the biggest opportunities (especially striking-" +
              "distance keywords and low-CTR pages), and give a concrete action plan.",
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "weekly_priorities",
    {
      title: "Weekly priorities",
      description: "Turn the latest weekly digest and active insights into a prioritized action list.",
    },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              "Call get_weekly_digest and get_ai_insights (scope 'portfolio', status 'active'). Produce a " +
              "single prioritized action list for the team this week, grouped by priority, with the expected " +
              "impact and which website each action applies to.",
          },
        },
      ],
    }),
  );

  return server;
}
