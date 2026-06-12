import { pgTable, serial, text, timestamp, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const platformCredentialsTable = pgTable("platform_credentials", {
  id: serial("id").primaryKey(),
  platform: text("platform").notNull().unique(),
  clientIdEncrypted: text("client_id_encrypted").notNull(),
  clientSecretEncrypted: text("client_secret_encrypted").notNull(),
  additionalConfig: text("additional_config"),
  testedAt: timestamp("tested_at"),
  testPassed: boolean("test_passed"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertPlatformCredentialSchema = createInsertSchema(platformCredentialsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertPlatformCredential = z.infer<typeof insertPlatformCredentialSchema>;
export type PlatformCredential = typeof platformCredentialsTable.$inferSelect;
