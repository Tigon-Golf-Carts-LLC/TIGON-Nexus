import {
  pgTable,
  serial,
  text,
  timestamp,
  integer,
  numeric,
  pgEnum,
} from "drizzle-orm/pg-core";
import { websitesTable } from "./websites";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const merchantProductStatusEnum = pgEnum("merchant_product_status", [
  "approved",
  "disapproved",
  "pending",
]);

export const merchantProductsTable = pgTable("merchant_products", {
  id: serial("id").primaryKey(),
  websiteId: integer("website_id")
    .notNull()
    .references(() => websitesTable.id, { onDelete: "cascade" }),
  productId: text("product_id"),
  title: text("title").notNull(),
  status: merchantProductStatusEnum("status").notNull(),
  issue: text("issue"),
  price: numeric("price", { precision: 10, scale: 2 }),
  clicks7d: integer("clicks_7d").notNull().default(0),
  impressions7d: integer("impressions_7d").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertMerchantProductSchema = createInsertSchema(merchantProductsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertMerchantProduct = z.infer<typeof insertMerchantProductSchema>;
export type MerchantProduct = typeof merchantProductsTable.$inferSelect;
