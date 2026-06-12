import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  pgEnum,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const discoveryStatusEnum = pgEnum("discovery_status", [
  "new",
  "reviewed",
  "dismissed",
  "merged",
]);

export const discoveriesTable = pgTable("discoveries", {
  id: serial("id").primaryKey(),
  domain: text("domain").notNull(),
  source: text("source").notNull(),
  websiteId: integer("website_id").references(() => websitesTable.id, {
    onDelete: "set null",
  }),
  status: discoveryStatusEnum("status").notNull().default("new"),
  message: text("message"),
  discoveredAt: timestamp("discovered_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertDiscoverySchema = createInsertSchema(discoveriesTable).omit({
  id: true,
  createdAt: true,
});
export type InsertDiscovery = z.infer<typeof insertDiscoverySchema>;
export type Discovery = typeof discoveriesTable.$inferSelect;
