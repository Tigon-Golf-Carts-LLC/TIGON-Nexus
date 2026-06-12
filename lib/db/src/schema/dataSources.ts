import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  boolean,
  pgEnum,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const syncFrequencyEnum = pgEnum("sync_frequency", [
  "manual",
  "hourly",
  "every_6h",
  "every_12h",
  "daily",
]);

export const dataSourceSettingsTable = pgTable("data_source_settings", {
  id: serial("id").primaryKey(),
  source: text("source").notNull().unique(),
  label: text("label").notNull(),
  syncFrequency: syncFrequencyEnum("sync_frequency").notNull().default("every_6h"),
  enabled: boolean("enabled").notNull().default(true),
  lastSyncAt: timestamp("last_sync_at"),
  // Seeded API quota meter values (daily quotas, demo data).
  quotaUsed: integer("quota_used").notNull().default(0),
  quotaLimit: integer("quota_limit").notNull().default(0),
  quotaResetAt: timestamp("quota_reset_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedByUserId: integer("updated_by_user_id").references(() => usersTable.id, {
    onDelete: "set null",
  }),
});

export const insertDataSourceSettingSchema = createInsertSchema(
  dataSourceSettingsTable,
).omit({ id: true, updatedAt: true });
export type InsertDataSourceSetting = z.infer<typeof insertDataSourceSettingSchema>;
export type DataSourceSetting = typeof dataSourceSettingsTable.$inferSelect;
