import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";

// Route-layer contract for GET /backups/integrity-history: the outcome query
// param is validated against the canonical INTEGRITY_OUTCOMES set. Unknown
// values are rejected with 400 BEFORE the service runs; valid (or absent)
// values pass through. Auth/admin middleware are stubbed to pass-through so the
// test isolates the route's own validation.

vi.mock("../middlewares/requireAuth", () => ({
  requireAuth: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => next(),
  requireAdmin: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => next(),
}));

const { getIntegrityHistoryMock } = vi.hoisted(() => ({
  getIntegrityHistoryMock: vi.fn(
    async (_query?: unknown): Promise<{ total: number; entries: never[] }> => ({
      total: 0,
      entries: [],
    }),
  ),
}));

// Keep the real INTEGRITY_OUTCOMES (the source of truth the route validates
// against) while stubbing the data-access function so no DB is touched.
vi.mock("../lib/backupService", async (importActual) => {
  const actual = await importActual<typeof import("../lib/backupService")>();
  return { ...actual, getIntegrityHistory: getIntegrityHistoryMock };
});

import archiveRouter from "./archive";

let baseUrl: string;
let server: ReturnType<express.Express["listen"]>;

beforeEach(() => {
  getIntegrityHistoryMock.mockClear();
});

async function startServer(): Promise<string> {
  const app = express();
  app.use((req, _res, next) => {
    // The router uses req.log; provide a no-op logger.
    (req as unknown as { log: Record<string, () => void> }).log = {
      info: () => {},
      warn: () => {},
      error: () => {},
      debug: () => {},
    };
    next();
  });
  app.use(archiveRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

beforeEach(async () => {
  baseUrl = await startServer();
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("GET /backups/integrity-history — outcome validation", () => {
  it("rejects an unknown outcome with 400 and does not call the service", async () => {
    const res = await fetch(
      `${baseUrl}/backups/integrity-history?outcome=bogus`,
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/Invalid outcome/);
    expect(getIntegrityHistoryMock).not.toHaveBeenCalled();
  });

  it.each(["passed", "failed", "inconclusive", "skipped"])(
    "accepts the valid outcome %s",
    async (outcome) => {
      const res = await fetch(
        `${baseUrl}/backups/integrity-history?outcome=${outcome}`,
      );
      expect(res.status).toBe(200);
      expect(getIntegrityHistoryMock).toHaveBeenCalledTimes(1);
      expect(getIntegrityHistoryMock.mock.calls[0][0]).toMatchObject({
        outcome,
      });
    },
  );

  it("treats an empty outcome as no filter (200, outcome null)", async () => {
    const res = await fetch(`${baseUrl}/backups/integrity-history?outcome=`);
    expect(res.status).toBe(200);
    expect(getIntegrityHistoryMock).toHaveBeenCalledTimes(1);
    expect(getIntegrityHistoryMock.mock.calls[0][0]).toMatchObject({
      outcome: null,
    });
  });

  it("passes valid from/to dates through to the service", async () => {
    const res = await fetch(
      `${baseUrl}/backups/integrity-history?from=2026-06-01&to=2026-06-30`,
    );
    expect(res.status).toBe(200);
    const arg = getIntegrityHistoryMock.mock.calls[0][0] as {
      from: Date | null;
      to: Date | null;
    };
    expect(arg.from).toBeInstanceOf(Date);
    expect(arg.to).toBeInstanceOf(Date);
  });
});
