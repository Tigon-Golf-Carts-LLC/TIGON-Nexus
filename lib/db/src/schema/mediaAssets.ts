import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  pgEnum,
} from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const mediaTypeEnum = pgEnum("media_type", ["image", "video"]);

export const mediaAssetsTable = pgTable("media_assets", {
  id: serial("id").primaryKey(),
  url: text("url").notNull(),
  type: mediaTypeEnum("type").notNull().default("image"),
  fileName: text("file_name").notNull(),
  width: integer("width"),
  height: integer("height"),
  uploadedByUserId: integer("uploaded_by_user_id").references(
    () => usersTable.id,
    { onDelete: "set null" },
  ),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertMediaAssetSchema = createInsertSchema(mediaAssetsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertMediaAsset = z.infer<typeof insertMediaAssetSchema>;
export type MediaAsset = typeof mediaAssetsTable.$inferSelect;
