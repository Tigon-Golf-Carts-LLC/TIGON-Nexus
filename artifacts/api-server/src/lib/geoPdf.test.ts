import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { buildGeoPdfInput, GEO_PDF_ENTRY, geoPdfInput } from "./geoPdf";
import { toolkitPackage, toolkitRunner } from "./geoToolkit";

const evidence = {
  origin: "https://example.com", fetchedAt: "2026-10-07T10:00:00.000Z",
  pages: [
    { url: "https://example.com", title: "Example", description: "Description", canonical: undefined, robots: undefined, headings: [], schemas: ['{"@type":"Organization"}'], text: "" },
    { url: "https://example.com/about", error: "Unavailable" },
  ],
  robots: null, llms: null, sitemapInventory: [], limitations: ["Sample only"],
};
describe("measured charted PDF", () => {
  it("builds validated input only from measured pages, never model scores", () => {
    const input = buildGeoPdfInput(evidence, "Example");
    expect(input.pages[0]).toMatchObject({ available: true, title: true, description: true, canonical: false, schema: true });
    expect(input.pages[1].available).toBe(false);
    expect(() => geoPdfInput.parse({ ...input, geo_score: 99 })).toThrow();
    expect(() => geoPdfInput.parse({ ...input, measuredAt: "invalid" })).toThrow();
  });
  it("executes the licensed generator with no network and produces a real charted PDF", () => {
    const dir = mkdtempSync(join(tmpdir(), "geo-pdf-test-"));
    try {
      writeFileSync(join(dir, "nexus-package.json"), JSON.stringify(toolkitPackage(GEO_PDF_ENTRY)));
      writeFileSync(join(dir, "nexus-evidence.json"), JSON.stringify(buildGeoPdfInput(evidence, "Example <unsafe & text>")));
      writeFileSync(join(dir, "runner.py"), `import socket\nsocket.socket.connect = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("NETWORK FORBIDDEN"))\n${toolkitRunner}`);
      const child = spawnSync("python3", ["runner.py", join(dir, "out")], {
        cwd: dir, encoding: "utf8", timeout: 15000,
        env: { PATH: process.env.PATH, PYTHONPATH: process.env.PYTHONPATH ?? "", PYTHONNOUSERSITE: "1" },
      });
      expect(child.status, child.stderr + child.stdout).toBe(0);
      expect(child.stdout).toContain("NEXUS_TOOLKIT_COMPLETED");
      const pdf = readFileSync(join(dir, "out/GEO-REPORT.pdf"));
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      expect(pdf.subarray(-1024).toString()).toContain("%%EOF");
      const result = JSON.parse(readFileSync(join(dir, "out/result.json"), "utf8"));
      expect(result.result.chart).toEqual({ labels: ["Title", "Description", "Canonical", "JSON-LD"], percentages: [100, 100, 0, 100], denominator: 1 });
      expect(readFileSync(join(dir, "out/LICENSE.txt"), "utf8")).toContain("Zubair Trabzada");
      expect(JSON.parse(readFileSync(join(dir, "out/report-input.json"), "utf8")).pages).toHaveLength(2);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
