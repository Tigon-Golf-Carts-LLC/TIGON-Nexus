import {
  db,
  annotationsTable,
  algorithmUpdatesTable,
  websitesTable,
  type Annotation as AnnotationRow,
  type AlgorithmUpdate,
} from "@workspace/db";
import { and, desc, eq, gte, or } from "drizzle-orm";
import { logger } from "./logger";

export type AnnotationPeriod = "7d" | "30d" | "90d" | "all";

/** A unified timeline item rendered on charts, fed to AI, and returned via MCP. */
export interface AnnotationItem {
  // For kind "annotation" this is the annotations row id (editable). For
  // "algorithm" it is the algorithm_updates row id (read-only, derived).
  id: number;
  kind: "annotation" | "algorithm";
  scope: "global" | "site";
  websiteId: number | null;
  date: string;
  title: string;
  description: string | null;
  source: "manual" | "auto";
  category: string;
  createdByEmail: string | null;
  createdAt: string | null;
}

const PERIOD_DAYS: Record<Exclude<AnnotationPeriod, "all">, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

/** ISO date (YYYY-MM-DD) `days` before today, or null for "all". */
export function periodFromDate(period: AnnotationPeriod): string | null {
  if (period === "all") return null;
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - PERIOD_DAYS[period]);
  return d.toISOString().slice(0, 10);
}

function mapAnnotation(r: AnnotationRow): AnnotationItem {
  return {
    id: r.id,
    kind: "annotation",
    scope: r.scope,
    websiteId: r.websiteId ?? null,
    date: r.date,
    title: r.title,
    description: r.description ?? null,
    source: r.source,
    category: r.category,
    createdByEmail: r.createdByEmail ?? null,
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
  };
}

function mapAlgorithmUpdate(r: AlgorithmUpdate): AnnotationItem {
  return {
    id: r.id,
    kind: "algorithm",
    scope: "global",
    websiteId: null,
    date: r.date,
    title: r.name,
    description: r.description ?? null,
    source: "auto",
    category: "algorithm_update",
    createdByEmail: null,
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
  };
}

/**
 * Return the merged timeline. When `websiteId` is provided, returns that site's
 * annotations plus all global annotations (incl. algorithm updates), since
 * global events affect every site. Without it, returns global-scoped items only
 * (the portfolio change log). Sorted newest-first.
 */
export async function getAnnotations(opts: {
  websiteId?: number | null;
  period?: AnnotationPeriod;
  from?: string | null;
}): Promise<AnnotationItem[]> {
  const period = opts.period ?? "all";
  const from = opts.from ?? periodFromDate(period);

  const annWhere = [] as ReturnType<typeof eq>[];
  if (opts.websiteId != null) {
    const scopeCond = or(
      eq(annotationsTable.scope, "global"),
      eq(annotationsTable.websiteId, opts.websiteId),
    )!;
    annWhere.push(scopeCond);
  } else {
    annWhere.push(eq(annotationsTable.scope, "global"));
  }
  if (from) annWhere.push(gte(annotationsTable.date, from));

  const annRows = await db
    .select()
    .from(annotationsTable)
    .where(and(...annWhere))
    .orderBy(desc(annotationsTable.date));

  const algoWhere = from ? gte(algorithmUpdatesTable.date, from) : undefined;
  const algoRows = await db
    .select()
    .from(algorithmUpdatesTable)
    .where(algoWhere)
    .orderBy(desc(algorithmUpdatesTable.date));

  const items = [
    ...annRows.map(mapAnnotation),
    ...algoRows.map(mapAlgorithmUpdate),
  ];
  items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return items;
}

export async function listAlgorithmUpdates(): Promise<AnnotationItem[]> {
  const rows = await db
    .select()
    .from(algorithmUpdatesTable)
    .orderBy(desc(algorithmUpdatesTable.date));
  return rows.map(mapAlgorithmUpdate);
}

export interface CreateAnnotationInput {
  scope: "global" | "site";
  websiteId?: number | null;
  date: string;
  title: string;
  description?: string | null;
  category?: string;
  createdByEmail?: string | null;
}

export async function createAnnotation(
  input: CreateAnnotationInput,
): Promise<AnnotationItem> {
  const websiteId = input.scope === "site" ? input.websiteId ?? null : null;
  const [row] = await db
    .insert(annotationsTable)
    .values({
      scope: input.scope,
      websiteId,
      date: input.date,
      title: input.title,
      description: input.description ?? null,
      source: "manual",
      category: input.category ?? "manual",
      createdByEmail: input.createdByEmail ?? null,
    })
    .returning();
  return mapAnnotation(row);
}

export async function getAnnotationRow(id: number): Promise<AnnotationRow | null> {
  const row = await db.query.annotationsTable.findFirst({
    where: eq(annotationsTable.id, id),
  });
  return row ?? null;
}

export async function websiteExists(id: number): Promise<boolean> {
  const row = await db.query.websitesTable.findFirst({
    where: eq(websitesTable.id, id),
    columns: { id: true },
  });
  return row != null;
}

export interface UpdateAnnotationInput {
  date?: string;
  title?: string;
  description?: string | null;
  category?: string;
  scope?: "global" | "site";
  websiteId?: number | null;
}

export async function updateAnnotation(
  id: number,
  input: UpdateAnnotationInput,
): Promise<AnnotationItem | null> {
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (input.date !== undefined) patch.date = input.date;
  if (input.title !== undefined) patch.title = input.title;
  if (input.description !== undefined) patch.description = input.description;
  if (input.category !== undefined) patch.category = input.category;
  if (input.scope !== undefined) {
    patch.scope = input.scope;
    patch.websiteId =
      input.scope === "global" ? null : input.websiteId ?? null;
  } else if (input.websiteId !== undefined) {
    patch.websiteId = input.websiteId;
  }
  const [row] = await db
    .update(annotationsTable)
    .set(patch)
    .where(eq(annotationsTable.id, id))
    .returning();
  return row ? mapAnnotation(row) : null;
}

export async function deleteAnnotation(id: number): Promise<void> {
  await db.delete(annotationsTable).where(eq(annotationsTable.id, id));
}

/**
 * Compact set of annotations overlapping the AI analysis window (~last 28d),
 * shaped for inclusion in the Claude insight context so it can attribute shifts
 * to real events. For site scope includes that site's items plus globals.
 */
export async function buildAnnotationContext(
  websiteId?: number,
): Promise<
  Array<{ date: string; title: string; category: string; scope: string; description?: string }>
> {
  const from = periodFromDate("30d");
  const items = await getAnnotations({ websiteId: websiteId ?? null, from });
  return items.slice(0, 25).map((a) => ({
    date: a.date,
    title: a.title,
    category: a.category,
    scope: a.scope,
    ...(a.description ? { description: a.description } : {}),
  }));
}

const ISO_DATE = () => new Date().toISOString().slice(0, 10);

/**
 * Best-effort auto-annotation for a newly discovered website. Failures never
 * break the originating discovery flow.
 */
export async function logDiscoveryAnnotation(
  websiteId: number | null,
  domain: string,
  source: string,
): Promise<void> {
  try {
    await db.insert(annotationsTable).values({
      scope: websiteId != null ? "site" : "global",
      websiteId,
      date: ISO_DATE(),
      title: `New property discovered: ${domain}`,
      description: `Auto-discovered via ${source} and added to the portfolio.`,
      source: "auto",
      category: "discovery",
    });
  } catch (err) {
    logger.error({ err, domain }, "Failed to write discovery annotation");
  }
}

/**
 * Best-effort auto-annotation for a major connection change (connect /
 * disconnect / reconnect). Global scope — these affect data across the fleet.
 */
export async function logConnectionAnnotation(
  action: "connected" | "disconnected" | "reconnected",
  platform: string,
  accountName: string,
): Promise<void> {
  const verb =
    action === "connected"
      ? "Connected"
      : action === "disconnected"
        ? "Disconnected"
        : "Reconnected";
  try {
    await db.insert(annotationsTable).values({
      scope: "global",
      websiteId: null,
      date: ISO_DATE(),
      title: `${verb} ${platform} account`,
      description: `${verb} ${platform} account "${accountName}". Data coverage may shift around this date.`,
      source: "auto",
      category: "connection",
    });
  } catch (err) {
    logger.error({ err, platform }, "Failed to write connection annotation");
  }
}

/** Resolve a website by numeric id or exact domain (for the MCP tool). */
export async function resolveWebsiteForAnnotations(args: {
  websiteId?: number;
  domain?: string;
}): Promise<{ id: number; domain: string } | null> {
  if (args.websiteId != null) {
    const w = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.id, args.websiteId),
    });
    return w ? { id: w.id, domain: w.domain } : null;
  }
  if (args.domain) {
    const w = await db.query.websitesTable.findFirst({
      where: eq(websitesTable.domain, args.domain),
    });
    return w ? { id: w.id, domain: w.domain } : null;
  }
  return null;
}
