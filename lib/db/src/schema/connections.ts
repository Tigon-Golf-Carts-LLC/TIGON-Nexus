import { pgTable, serial, text, timestamp, integer, pgEnum } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const connectionStatusEnum = pgEnum("connection_status", [
  "connected",
  "expired",
  "error",
  "syncing",
]);

export const connectionsTable = pgTable("connections", {
  id: serial("id").primaryKey(),
  platform: text("platform").notNull(),
  userId: integer("user_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  accountName: text("account_name").notNull(),
  accountEmail: text("account_email"),
  avatarUrl: text("avatar_url"),
  status: connectionStatusEnum("status").notNull().default("connected"),
  accessTokenEncrypted: text("access_token_encrypted").notNull(),
  refreshTokenEncrypted: text("refresh_token_encrypted"),
  tokenExpiresAt: timestamp("token_expires_at"),
  scopes: text("scopes"),
  propertyCount: integer("property_count").notNull().default(0),
  lastSynced: timestamp("last_synced"),
  errorMessage: text("error_message"),
  externalAccountId: text("external_account_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertConnectionSchema = createInsertSchema(connectionsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertConnection = z.infer<typeof insertConnectionSchema>;
export type Connection = typeof connectionsTable.$inferSelect;
