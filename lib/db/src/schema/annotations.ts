import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  date,
  pgEnum,
  index,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

/**
 * Change Log & Annotations (Phase 8.7).
 *
 * `annotationsTable` holds timeline events that correlate traffic shifts with
 * real-world causes — manual ones logged by users ("redesigned homepage",
 * "migrated host", "launched spring campaign") and auto ones written by the
 * platform (new site discoveries, major connection changes).
 *
 * `algorithmUpdatesTable` is a small, manually-updatable reference table of
 * known Google algorithm updates. It is NOT a live feed — rows are seeded and
 * surfaced as global, read-only annotations alongside the editable rows above.
 */

export const annotationScopeEnum = pgEnum("annotation_scope", ["global", "site"]);
export const annotationSourceEnum = pgEnum("annotation_source", ["manual", "auto"]);

export const annotationsTable = pgTable(
  "annotations",
  {
    id: serial("id").primaryKey(),
    scope: annotationScopeEnum("scope").notNull().default("site"),
    websiteId: integer("website_id").references(() => websitesTable.id, {
      onDelete: "cascade",
    }),
    // The date the event happened (used to place markers on trend charts).
    date: date("date").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    source: annotationSourceEnum("source").notNull().default("manual"),
    // Free-text classifier: manual | discovery | connection | algorithm_update
    // | redesign | migration | campaign | content | technical | other.
    category: text("category").notNull().default("manual"),
    createdByEmail: text("created_by_email"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("annotations_website_idx").on(t.websiteId),
    index("annotations_date_idx").on(t.date),
  ],
);

export const algorithmUpdatesTable = pgTable(
  "algorithm_updates",
  {
    id: serial("id").primaryKey(),
    date: date("date").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    // core | spam | helpful_content | product_reviews | reviews | other
    updateType: text("update_type").notNull().default("core"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("algorithm_updates_date_idx").on(t.date)],
);

export const insertAnnotationSchema = createInsertSchema(annotationsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertAnnotation = z.infer<typeof insertAnnotationSchema>;
export type Annotation = typeof annotationsTable.$inferSelect;

export const insertAlgorithmUpdateSchema = createInsertSchema(
  algorithmUpdatesTable,
).omit({ id: true, createdAt: true });
export type InsertAlgorithmUpdate = z.infer<typeof insertAlgorithmUpdateSchema>;
export type AlgorithmUpdate = typeof algorithmUpdatesTable.$inferSelect;
