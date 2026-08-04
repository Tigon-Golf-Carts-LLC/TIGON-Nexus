import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  boolean,
  numeric,
  jsonb,
  pgEnum,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const alertTypeEnum = pgEnum("alert_type", [
  "anomaly_clicks",
  "anomaly_impressions",
  "anomaly_sessions",
  "traffic_drop",
  "index_drop",
  "manual_action",
  "security_issue",
  "merchant_disapproval",
  "connection_broken",
  "post_failed",
  "uptime_down",
  "ssl_expiring",
  "negative_review",
  "backup_integrity",
  "keyword_movement",
  "test",
]);

export const alertSeverityEnum = pgEnum("alert_severity", [
  "critical",
  "high",
  "medium",
  "low",
  "info",
]);

export const alertStatusEnum = pgEnum("alert_status", [
  "open",
  "acknowledged",
  "resolved",
]);

export const deliveryChannelEnum = pgEnum("delivery_channel", [
  "in_app",
  "email",
  "slack",
]);

export const deliveryStatusEnum = pgEnum("delivery_status", [
  "sent",
  "skipped",
  "failed",
]);

export const alertsTable = pgTable(
  "alerts",
  {
    id: serial("id").primaryKey(),
    type: alertTypeEnum("type").notNull(),
    severity: alertSeverityEnum("severity").notNull(),
    status: alertStatusEnum("status").notNull().default("open"),
    websiteId: integer("website_id").references(() => websitesTable.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    message: text("message").notNull(),
    // Optional metric context for anomaly/traffic alerts.
    metric: text("metric"),
    value: numeric("value", { precision: 14, scale: 2 }),
    baseline: numeric("baseline", { precision: 14, scale: 2 }),
    deviation: numeric("deviation", { precision: 8, scale: 2 }),
    // Free-form structured payload (e.g. failed platforms, ssl expiry date).
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    // Dedup key: alerts with the same key in an open state are not re-created.
    // For keyword_movement alerts a partial unique index enforces at-most-one
    // per site per ISO week regardless of status (see index below).
    dedupeKey: text("dedupe_key"),
    acknowledgedByUserId: integer("acknowledged_by_user_id").references(
      () => usersTable.id,
      { onDelete: "set null" },
    ),
    acknowledgedAt: timestamp("acknowledged_at"),
    resolvedByUserId: integer("resolved_by_user_id").references(
      () => usersTable.id,
      { onDelete: "set null" },
    ),
    resolvedAt: timestamp("resolved_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // Partial unique index for keyword_movement alerts: enforces at-most-one
    // per (site, ISO week) even across resolved/re-open cycles.  Other alert
    // types can legitimately reuse the same dedupeKey after resolution, so the
    // filter prevents the constraint from touching them.
    uniqueIndex("keyword_movement_week_dedupe_idx")
      .on(t.dedupeKey)
      .where(sql`type = 'keyword_movement'`),
  ],
);

export const insertAlertSchema = createInsertSchema(alertsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertAlert = z.infer<typeof insertAlertSchema>;
export type Alert = typeof alertsTable.$inferSelect;

export const notificationPreferencesTable = pgTable("notification_preferences", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .unique()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  channelInApp: boolean("channel_in_app").notNull().default(true),
  channelEmail: boolean("channel_email").notNull().default(false),
  channelSlack: boolean("channel_slack").notNull().default(false),
  // Minimum severity that triggers a delivery to this user.
  minSeverity: alertSeverityEnum("min_severity").notNull().default("medium"),
  // Alert types this user has muted.
  mutedTypes: text("muted_types").array(),
  // When true, only alerts for the user's starred sites are delivered.
  starredSitesOnly: boolean("starred_sites_only").notNull().default(false),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertNotificationPreferenceSchema = createInsertSchema(
  notificationPreferencesTable,
).omit({ id: true, updatedAt: true });
export type InsertNotificationPreference = z.infer<
  typeof insertNotificationPreferenceSchema
>;
export type NotificationPreference =
  typeof notificationPreferencesTable.$inferSelect;

export const alertDeliveriesTable = pgTable("alert_deliveries", {
  id: serial("id").primaryKey(),
  alertId: integer("alert_id")
    .notNull()
    .references(() => alertsTable.id, { onDelete: "cascade" }),
  userId: integer("user_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  channel: deliveryChannelEnum("channel").notNull(),
  status: deliveryStatusEnum("status").notNull(),
  detail: text("detail"),
  // In-app read tracking (null = unread).
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertAlertDeliverySchema = createInsertSchema(
  alertDeliveriesTable,
).omit({ id: true, createdAt: true });
export type InsertAlertDelivery = z.infer<typeof insertAlertDeliverySchema>;
export type AlertDelivery = typeof alertDeliveriesTable.$inferSelect;

export const uptimeStatusEnum = pgEnum("uptime_status", ["up", "down"]);

export const uptimeChecksTable = pgTable("uptime_checks", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .references(() => websitesTable.id, { onDelete: "cascade" }),
  status: uptimeStatusEnum("status").notNull(),
  responseMs: integer("response_ms"),
  statusCode: integer("status_code"),
  sslValid: boolean("ssl_valid").notNull().default(true),
  sslExpiresAt: timestamp("ssl_expires_at"),
  checkedAt: timestamp("checked_at").notNull().defaultNow(),
});

export const insertUptimeCheckSchema = createInsertSchema(uptimeChecksTable).omit(
  { id: true, checkedAt: true },
);
export type InsertUptimeCheck = z.infer<typeof insertUptimeCheckSchema>;
export type UptimeCheck = typeof uptimeChecksTable.$inferSelect;

// Generic encrypted key/value app settings (e.g. Slack webhook URL).
export const appSettingsTable = pgTable("app_settings", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(),
  valueEncrypted: text("value_encrypted"),
  updatedByUserId: integer("updated_by_user_id").references(
    () => usersTable.id,
    { onDelete: "set null" },
  ),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertAppSettingSchema = createInsertSchema(appSettingsTable).omit({
  id: true,
  updatedAt: true,
});
export type InsertAppSetting = z.infer<typeof insertAppSettingSchema>;
export type AppSetting = typeof appSettingsTable.$inferSelect;
