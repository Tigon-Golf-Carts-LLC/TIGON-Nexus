import { pgTable, uuid, integer, text, jsonb, timestamp, index } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const nexusConversationsTable = pgTable("nexus_conversations", {
  id: uuid("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  messages: jsonb("messages").notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("nexus_conversations_user_idx").on(t.userId), index("nexus_conversations_retention_idx").on(t.updatedAt, t.userId)]);

export const nexusChatRetentionTable = pgTable("nexus_chat_retention", {
  userId: integer("user_id").primaryKey().references(() => usersTable.id, { onDelete: "cascade" }),
  retentionDays: integer("retention_days").notNull().default(0),
  policySince: timestamp("policy_since", { withTimezone: true }).notNull().defaultNow(),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  lastOutcome: text("last_outcome"),
});

export const nexusSpeechQuotaTable = pgTable("nexus_speech_quota", {
  provider: text("provider").primaryKey(),
  monthlyCharacters: integer("monthly_characters").notNull().default(0),
});

export const nexusSpeechUsageTable = pgTable("nexus_speech_usage", {
  id: uuid("id").primaryKey(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  requestedCharacters: integer("requested_characters").notNull(),
  countedCharacters: integer("counted_characters").notNull(),
  result: text("result").notNull(),
  providerUsage: jsonb("provider_usage").$type<Record<string, number>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("nexus_speech_usage_created_idx").on(t.createdAt)]);
