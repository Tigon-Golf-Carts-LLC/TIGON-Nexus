import {
  db,
  websitesTable,
  annotationsTable,
  algorithmUpdatesTable,
} from "@workspace/db";
import { eq } from "drizzle-orm";

/**
 * Seed for Phase 8.7: Change Log & Annotations.
 *
 * Seeds a reference list of known Google algorithm updates (2024–2026) and a
 * handful of sample manual annotations on top sites that land inside the chart
 * window (daily metrics run 2026-05-15 → 2026-06-11) so markers are visible.
 *
 * Unlike the numeric seed phases, there are NO mirrored deterministic
 * generators here — the data is a static curated list. Re-running is safe:
 * algorithm updates upsert by name; sample annotations are skipped if a
 * matching (date,title) manual row already exists.
 */

// Known Google algorithm updates. Read-only reference surfaced as global,
// kind="algorithm" annotations on every timeline. Dates are official rollout
// start dates. The most recent few fall inside / near the metrics window.
const ALGORITHM_UPDATES: Array<{
  date: string;
  name: string;
  description: string;
  updateType: string;
}> = [
  {
    date: "2024-03-05",
    name: "March 2024 Core Update",
    description:
      "Major core update combined with new spam policies; large-scale reduction of unhelpful, low-quality content in search results.",
    updateType: "core",
  },
  {
    date: "2024-06-20",
    name: "June 2024 Spam Update",
    description: "Spam update targeting policy-violating content and manipulative practices.",
    updateType: "spam",
  },
  {
    date: "2024-08-15",
    name: "August 2024 Core Update",
    description:
      "Core update aimed at better surfacing genuinely useful content and rewarding sites hit by prior updates that improved.",
    updateType: "core",
  },
  {
    date: "2024-11-11",
    name: "November 2024 Core Update",
    description: "Broad core update refining overall ranking systems and content quality assessment.",
    updateType: "core",
  },
  {
    date: "2024-12-12",
    name: "December 2024 Core Update",
    description: "Second December core update following close on the November rollout.",
    updateType: "core",
  },
  {
    date: "2025-03-13",
    name: "March 2025 Core Update",
    description: "Broad core update with continued emphasis on helpful, people-first content.",
    updateType: "core",
  },
  {
    date: "2025-06-30",
    name: "June 2025 Core Update",
    description: "Broad core update adjusting relevance and quality signals across verticals.",
    updateType: "core",
  },
  {
    date: "2025-09-09",
    name: "September 2025 Spam Update",
    description: "Spam update enforcing search-spam policies against scaled and manipulative content.",
    updateType: "spam",
  },
  {
    date: "2025-12-05",
    name: "December 2025 Core Update",
    description: "Year-end broad core update refining ranking quality systems.",
    updateType: "core",
  },
  {
    date: "2026-03-10",
    name: "March 2026 Core Update",
    description: "Broad core update; reweighting of content quality and experience signals.",
    updateType: "core",
  },
  {
    date: "2026-05-22",
    name: "May 2026 Core Update",
    description:
      "Broad core update rolling out mid-window; expect ranking volatility across content sites for ~2 weeks.",
    updateType: "core",
  },
  {
    date: "2026-06-04",
    name: "June 2026 Reviews Update",
    description:
      "Reviews-focused update rewarding in-depth, first-hand product review content over thin aggregations.",
    updateType: "reviews",
  },
];

// Sample manual annotations on top sites, inside the 2026-05-15 → 2026-06-11
// metrics window so they render as chart markers. websiteId is resolved by
// domain at run time. Global rows use domain=null.
const SAMPLE_ANNOTATIONS: Array<{
  domain: string | null;
  scope: "global" | "site";
  date: string;
  title: string;
  description: string;
  category: string;
}> = [
  {
    domain: "tigongolfcarts.com",
    scope: "site",
    date: "2026-05-20",
    title: "Homepage redesign launched",
    description:
      "Shipped a new homepage with revamped hero, model finder, and dealer locator. Watch CTR and engagement.",
    category: "redesign",
  },
  {
    domain: "tigongolfcarts.com",
    scope: "site",
    date: "2026-06-02",
    title: "Summer financing campaign live",
    description: "Launched 0% APR summer financing landing pages and promoted them across channels.",
    category: "campaign",
  },
  {
    domain: "golfcartblog.com",
    scope: "site",
    date: "2026-05-27",
    title: "Published 12 new buyer-guide articles",
    description: "Large content push targeting striking-distance buyer-intent queries.",
    category: "content",
  },
  {
    domain: "electriccartreviews.com",
    scope: "site",
    date: "2026-06-05",
    title: "URL migration to new category structure",
    description: "Migrated /reviews/* to /electric/* with 301s. Monitor for crawl/redirect issues.",
    category: "migration",
  },
  {
    domain: "tigonelectric.com",
    scope: "site",
    date: "2026-05-18",
    title: "Core Web Vitals remediation deployed",
    description: "Shipped image lazy-loading and CSS cleanup to fix mobile LCP/CLS on key pages.",
    category: "technical",
  },
  {
    domain: null,
    scope: "global",
    date: "2026-05-25",
    title: "Portfolio-wide schema markup rollout",
    description:
      "Deployed Product and LocalBusiness structured data across the fleet via the shared template.",
    category: "technical",
  },
];

async function main(): Promise<void> {
  let algoCount = 0;
  for (const u of ALGORITHM_UPDATES) {
    const existing = await db.query.algorithmUpdatesTable.findFirst({
      where: eq(algorithmUpdatesTable.name, u.name),
    });
    if (existing) {
      await db
        .update(algorithmUpdatesTable)
        .set({ date: u.date, description: u.description, updateType: u.updateType })
        .where(eq(algorithmUpdatesTable.id, existing.id));
    } else {
      await db.insert(algorithmUpdatesTable).values(u);
    }
    algoCount += 1;
  }

  let annCount = 0;
  for (const a of SAMPLE_ANNOTATIONS) {
    let websiteId: number | null = null;
    if (a.domain) {
      const w = await db.query.websitesTable.findFirst({
        where: eq(websitesTable.domain, a.domain),
      });
      if (!w) {
        console.warn(`Skipping annotation for unknown domain ${a.domain}`);
        continue;
      }
      websiteId = w.id;
    }

    const existing = await db.query.annotationsTable.findFirst({
      where: eq(annotationsTable.title, a.title),
    });
    if (existing) continue;

    await db.insert(annotationsTable).values({
      scope: a.scope,
      websiteId,
      date: a.date,
      title: a.title,
      description: a.description,
      source: "manual",
      category: a.category,
      createdByEmail: "seed@tigongolfcarts.com",
    });
    annCount += 1;
  }

  console.log(
    `Phase 8.7 seed complete: ${algoCount} algorithm updates, ${annCount} sample annotations inserted.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
