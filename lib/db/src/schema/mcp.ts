import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  boolean,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

/**
 * OAuth 2.1 Dynamic Client Registration records. Each remote MCP client (e.g.
 * Claude) registers itself once and receives a public `clientId`. Clients are
 * public (PKCE, no client secret).
 */
export const mcpClientsTable = pgTable("mcp_clients", {
  id: serial("id").primaryKey(),
  clientId: text("client_id").notNull().unique(),
  clientName: text("client_name").notNull(),
  redirectUris: text("redirect_uris").array().notNull(),
  grantTypes: text("grant_types").array().notNull().default(["authorization_code", "refresh_token"]),
  responseTypes: text("response_types").array().notNull().default(["code"]),
  tokenEndpointAuthMethod: text("token_endpoint_auth_method").notNull().default("none"),
  scope: text("scope"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Short-lived PKCE authorization codes. The plaintext code is never stored —
 * only a SHA-256 hash. Codes are single-use (`used`) and expire quickly.
 */
export const mcpAuthCodesTable = pgTable("mcp_auth_codes", {
  id: serial("id").primaryKey(),
  codeHash: text("code_hash").notNull().unique(),
  clientId: text("client_id").notNull(),
  userId: integer("user_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  codeChallengeMethod: text("code_challenge_method").notNull().default("S256"),
  scope: text("scope"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  used: boolean("used").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Opaque, revocable access + refresh tokens. Only SHA-256 hashes are stored so
 * the database never holds usable bearer credentials. Tokens are bound to a
 * user and carry a `clientName` snapshot for the Connected Apps UI.
 */
export const mcpTokensTable = pgTable("mcp_tokens", {
  id: serial("id").primaryKey(),
  accessTokenHash: text("access_token_hash").notNull().unique(),
  refreshTokenHash: text("refresh_token_hash").unique(),
  clientId: text("client_id").notNull(),
  clientName: text("client_name").notNull(),
  userId: integer("user_id")
    .notNull()
    .references(() => usersTable.id, { onDelete: "cascade" }),
  scope: text("scope"),
  accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }).notNull(),
  refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }),
  revoked: boolean("revoked").notNull().default(false),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertMcpClientSchema = createInsertSchema(mcpClientsTable).omit({
  id: true,
  createdAt: true,
});
export const insertMcpAuthCodeSchema = createInsertSchema(mcpAuthCodesTable).omit({
  id: true,
  createdAt: true,
});
export const insertMcpTokenSchema = createInsertSchema(mcpTokensTable).omit({
  id: true,
  createdAt: true,
});

export type InsertMcpClient = z.infer<typeof insertMcpClientSchema>;
export type InsertMcpAuthCode = z.infer<typeof insertMcpAuthCodeSchema>;
export type InsertMcpToken = z.infer<typeof insertMcpTokenSchema>;
export type McpClient = typeof mcpClientsTable.$inferSelect;
export type McpAuthCode = typeof mcpAuthCodesTable.$inferSelect;
export type McpToken = typeof mcpTokensTable.$inferSelect;
