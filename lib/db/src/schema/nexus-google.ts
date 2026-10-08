import { pgTable, integer, uuid, text, timestamp, boolean, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { usersTable } from "./users";

export const nexusGoogleAccountsTable = pgTable("nexus_google_accounts", {
  userId: integer("user_id").primaryKey().references(() => usersTable.id, { onDelete: "cascade" }),
  generation: uuid("generation").notNull(),
  googleSub: text("google_sub").notNull(),
  accountEmail: text("account_email").notNull(),
  accessTokenEncrypted: text("access_token_encrypted").notNull(),
  refreshTokenEncrypted: text("refresh_token_encrypted"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  scopes: text("scopes").notNull(),
  emailEnabled: boolean("email_enabled").notNull().default(true),
  calendarEnabled: boolean("calendar_enabled").notNull().default(true),
  calendarId: text("calendar_id").notNull().default("primary"),
  timeZone: text("time_zone").notNull().default("UTC"),
  retentionDays: integer("retention_days").notNull().default(0),
});
export const nexusGoogleOauthTable = pgTable("nexus_google_oauth", {
  stateHash: text("state_hash").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  verifierEncrypted: text("verifier_encrypted").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
export const nexusGoogleProposalsTable = pgTable("nexus_google_proposals", {
  id: uuid("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  generation: uuid("generation").notNull(),
  kind: text("kind").notNull(),
  status: text("status").notNull().default("pending"),
  beforeEncrypted: text("before_encrypted").notNull(),
  afterEncrypted: text("after_encrypted").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sourceUrl: text("source_url"),
  contentDeletedAt: timestamp("content_deleted_at", { withTimezone: true }),
}, t => [index("nexus_google_proposals_user_idx").on(t.userId),
  index("nexus_google_proposals_retention_idx").on(t.createdAt, t.userId)]);
export const insertNexusGoogleAccountSchema = createInsertSchema(nexusGoogleAccountsTable);
export const insertNexusGoogleOauthSchema = createInsertSchema(nexusGoogleOauthTable);
export const insertNexusGoogleProposalSchema = createInsertSchema(nexusGoogleProposalsTable);
export type NexusGoogleAccount = typeof nexusGoogleAccountsTable.$inferSelect;
export type NexusGoogleOauth = typeof nexusGoogleOauthTable.$inferSelect;
export type NexusGoogleProposalRow = typeof nexusGoogleProposalsTable.$inferSelect;
