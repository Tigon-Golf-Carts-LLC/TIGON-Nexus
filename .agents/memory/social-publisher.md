---
name: Social Publisher (Phase 5)
description: Conventions and authz/workflow constraints for the Publisher module (posts, targets, media, AI assist).
---

# Social Publisher

The Publisher (`/publisher`) lets the team compose once and customize per platform, queue/schedule, and run an approval workflow. Publishing is **simulated** — `/posts/:id/publish` sets target statuses + `publishedAt` and seeds analytics; nothing hits a real social API.

## Authorization & workflow constraints

- **All mutations on posts and media require publisher/admin** (`canPublish(role)` = admin|publisher). Viewers/analysts are read-only. This must be enforced server-side in each route, not just the UI — media create/delete is easy to forget.
- **Approval workflow is enforced at create**: `POST /posts` only accepts status `draft` or `approved`. Reaching `scheduled`/`published`/`failed` must go through `/posts/:id/status` or `/posts/:id/publish`. Do not trust the OpenAPI-generated `status` enum in the create body to gate this — restrict it explicitly in the handler.
- `PATCH /posts/:id` validates the full payload (e.g. duplicate target platforms → 400) **before any DB write**, and replaces targets inside a `db.transaction` so a validation failure never leaves partially-persisted changes.
- Published posts cannot be edited (`PATCH` returns 409).

## OpenAPI naming gotcha

Request-body schemas use an `Input` suffix (e.g. `CreateSocialPostInput`) because Orval generates the validation Zod const as `<OperationId>Body` (e.g. `CreatePostBody`). Naming a schema `...Body` collides with the generated const. Import the generated `*Body` consts from `@workspace/api-zod` for validation.

## Icons

`react-icons/si` has `SiMeta`, `SiX`, `SiYoutube` but **no `SiLinkedin`** — use `import { FaLinkedin } from "react-icons/fa6"`.
