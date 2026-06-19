---
name: Orval request-body naming collision (TS2308)
description: Why an inline POST requestBody schema breaks @workspace/api-zod typecheck, and the fix.
---

# Orval inline request-body causes TS2308 in @workspace/api-zod

The zod orval project emits BOTH a zod schema (`generated/api.ts`) and a TS model
type (`generated/types/`), and `lib/api-zod/src/index.ts` does `export *` from
both. A name present in both files collides:
`Module "./generated/api" has already exported a member named 'X'`.

**Trigger:** giving a POST `requestBody` either an INLINE object schema, or a
`$ref` to a component schema whose name equals the operationId-derived body name
(`<OperationId>Body`). Both make orval emit a zod schema `<OperationId>Body` AND a
TS type of the same name → collision.

**Why:** orval names a request-body zod schema `PascalCase(operationId)+"Body"`.
If the underlying component schema is also named that (or the body is inline so
the type is auto-named the same), the type and the zod const collide on re-export.

**How to apply:** make the request body a `$ref` to a NAMED component schema whose
name differs from `<OperationId>Body`. Example: operationId
`generateSerpRecommendations` (zod body `GenerateSerpRecommendationsBody`) →
name the component `SerpRecommendationGenerateInput`. Result: zod body
`GenerateSerpRecommendationsBody` + type `SerpRecommendationGenerateInput`, no clash.
This mirrors existing routes (e.g. `addCompetitor` body `$ref`s `CompetitorInput`).

**Gotcha:** orval's `clean:true` did NOT remove a stale `generated/types/<name>.ts`
left from a prior shape; delete the stale file manually before regenerating.

**Note:** `pnpm --filter @workspace/api-spec run codegen` often times out from bash;
run `pnpm --filter @workspace/api-spec exec orval --config ./orval.config.ts` instead.
