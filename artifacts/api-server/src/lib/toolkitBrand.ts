import { createHash } from "node:crypto";
import { z } from "zod/v4";
import bundle from "./geoBundle.json";

const text = z.string().max(300).refine((v) => !/[\x00-\x1f]/.test(v), "Control characters are not allowed");
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a six-digit hex color");
export const brandSchema = z.object({
  name: text.trim().min(1).optional(),
  cover_tag: text.optional(),
  website: text.optional(),
  phone: text.optional(),
  contact_name: text.optional(),
  colors: z.object({
    primary: color.optional(), primary_bright: color.optional(), secondary: color.optional(),
    bg_deep: color.optional(), bg_dark: color.optional(), bg_card: color.optional(),
    border: color.optional(), text_primary: color.optional(), text_secondary: color.optional(),
    text_accent: color.optional(),
  }).strict().optional(),
}).strict();
export type BrandConfig = z.infer<typeof brandSchema>;
export function parseBrand(content: string): BrandConfig {
  if (Buffer.byteLength(content) > 16000) throw new Error("Brand configuration exceeds 16 KB");
  return brandSchema.parse(JSON.parse(content));
}
export function brandState(config?: BrandConfig) {
  const configJson = config ? JSON.stringify(brandSchema.parse(config), null, 2) :
    bundle.find((f) => f.path === "white-label/brand.example.json")!.content;
  return {
    configJson, source: config ? "agency" as const : "bundled-example" as const,
    revision: createHash("sha256").update(configJson).digest("hex"),
  };
}
