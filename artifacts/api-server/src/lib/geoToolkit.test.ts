import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import bundle from "./geoBundle.json";
import { toolkitPackage, toolkitRunner, toolkitSupport } from "./geoToolkit";
import { brandState, parseBrand } from "./toolkitBrand";

const origin = "https://example.com";
const html = `<html><head><title>Fixture Company</title><meta name="description" content="Fixture description"></head><body>
<h1>What is a fixture?</h1><p>A fixture is a controlled test input used to verify software behavior. According to our research, 75% of test results rely on repeatable data. This paragraph contains enough words for the citability scorer to analyze it.</p>
<a href="/about">About us</a><a href="http://169.254.169.254/private">Offsite trap</a></body></html>`;
const snap = (text: string, status = 200) => ({ text, status, url: origin, headers: { "content-type": "text/html" } });
const evidence = { origin, snapshots: {
  [origin]: snap(html), [`${origin}/about`]: snap(html),
  [`${origin}/robots.txt`]: snap("User-agent: GPTBot\nDisallow: /"),
  [`${origin}/llms.txt`]: snap("# Fixture\n> Description\n## Pages\n- [About](https://example.com/about)"),
  [`${origin}/llms-full.txt`]: snap("Not found", 404),
  [`${origin}/sitemap.xml`]: snap("<urlset><url><loc>https://example.com/about</loc></url></urlset>"),
} };

function run(key: string, input = evidence, brand = brandState()) {
  const dir = mkdtempSync(join(tmpdir(), "geo-toolkit-test-"));
  try {
    writeFileSync(join(dir, "nexus-package.json"), JSON.stringify(toolkitPackage(key, brand)));
    writeFileSync(join(dir, "nexus-evidence.json"), JSON.stringify(input));
    // Development tests execute only checked-in sources, never uploaded content.
    // Strip credentials and hard-fail any accidental socket connection.
    writeFileSync(join(dir, "runner.py"), `import socket\nsocket.socket.connect = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("NETWORK FORBIDDEN"))\n${toolkitRunner}`);
    const output = join(dir, "output");
    const child = spawnSync("python3", ["runner.py", output], {
      cwd: dir, encoding: "utf8", timeout: 10000,
      env: { PATH: process.env.PATH, PYTHONPATH: process.env.PYTHONPATH ?? "", PYTHONNOUSERSITE: "1" },
    });
    if (child.status !== 0) return { status: child.status, stderr: child.stderr, result: null, llms: "" };
    expect(child.stdout).toContain("NEXUS_TOOLKIT_COMPLETED");
    expect(readFileSync(join(output, "LICENSE.txt"), "utf8")).toContain("Zubair Trabzada");
    return {
      status: child.status, stderr: child.stderr,
      result: JSON.parse(readFileSync(join(output, "result.json"), "utf8")),
      report: readFileSync(join(output, "report.html"), "utf8"),
      llms: key.endsWith("llmstxt_generator.py") ? readFileSync(join(output, "llms.txt"), "utf8") : "",
      llmsFull: key.endsWith("llmstxt_generator.py") ? readFileSync(join(output, "llms-full.txt"), "utf8") : "",
    };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

describe("bundled utility audit and real offline execution", () => {
  it("applies changed branding to generated reports and both llms deliverables without replacing site identity", () => {
    const first = brandState({ name: "Agency One", colors: { primary: "#123456" } });
    const second = brandState({ name: "Agency Two <script>alert(1)</script>", colors: { primary: "#ABCDEF" } });
    const a = run("scripts/llmstxt_generator.py", evidence, first);
    const b = run("scripts/llmstxt_generator.py", evidence, second);
    expect(a.status, a.stderr).toBe(0);
    expect(b.status, b.stderr).toBe(0);
    expect(a.report).toContain("Agency One");
    expect(a.report).toContain("#123456");
    expect(b.report).toContain("#ABCDEF");
    expect(b.report).not.toContain("<script>");
    expect(a.report).not.toBe(b.report);
    for (const text of [a.llms, a.llmsFull]) {
      expect(text).toContain("# Fixture Company");
      expect(text).toContain("## Prepared by");
      expect(text).toContain("Agency One");
    }
    expect(b.llms).toContain("Agency Two");
    expect(b.llms).not.toContain("Agency One");
    expect(b.result.brand_config.revision).toBe(second.revision);
  });
  it("loads agency overrides, merges defaults, and records exact config without modifying upstream", () => {
    const brand = brandState(parseBrand('{"name":"Fixture Agency","colors":{"primary":"#123456"}}'));
    const result = run("white-label/brand_config.py", evidence, brand);
    expect(result.status, result.stderr).toBe(0);
    expect(result.result.result.name).toBe("Fixture Agency");
    expect(result.result.result.colors.primary).toBe("#123456");
    expect(result.result.result.colors.bg_deep).toBe("#0A0A0F");
    expect(result.report).toContain("Fixture Agency");
    expect(result.report).toContain("#123456");
    expect(result.result.brand_config).toMatchObject({ source: "agency", revision: brand.revision });
    const pkg = toolkitPackage("white-label/brand_config.py", brand);
    for (const file of bundle.filter((f) => f.path.startsWith("white-label/"))) expect(pkg.files).toContainEqual(file);
    expect(run("white-label/brand_config.py").result.brand_config.source).toBe("bundled-example");
  });
  it("rejects malformed JSON, invalid types, unsafe keys and invalid colors", () => {
    for (const value of ['{', '[]', '{"name":4}', '{"colors":{"primary":"red"}}', '{"extra":true}', '{"__proto__":{}}', '{"name":""}']) {
      expect(() => parseBrand(value)).toThrow();
    }
    expect(parseBrand('{"phone":""}')).toEqual({ phone: "" });
  });
  it("classifies every bundled executable; rejects unsupported entry points", () => {
    const scripts = bundle.filter((f) => f.path.endsWith(".py"));
    expect(scripts).toHaveLength(7);
    for (const file of scripts) expect(toolkitSupport(file.path).status).not.toBe("unverified");
    for (const file of scripts.filter((f) => toolkitSupport(f.path).status === "unsupported")) {
      expect(() => toolkitPackage(file.path)).toThrow(/Unsupported/);
    }
    expect(toolkitSupport(null).status).toBe("unverified");
    const pkg = toolkitPackage("scripts/fetch_page.py");
    expect(pkg.files.find((f) => f.path === "scripts/fetch_page.py")).toEqual(bundle.find((f) => f.path === "scripts/fetch_page.py"));
    expect(pkg.files.some((f) => f.path === "white-label/brand.example.json")).toBe(true);
  });
  it("executes the original fetch utility with collected HTTP status and crawler rules", () => {
    const result = run("scripts/fetch_page.py");
    expect(result.stderr, result.stderr).not.toContain("Traceback");
    expect(result.status).toBe(0);
    expect(result.result.result.page.title).toBe("Fixture Company");
    expect(result.result.result.robots.ai_crawler_status.GPTBot).toBe("BLOCKED");
    expect(result.result.result.llms.llms_full_txt.exists).toBe(false);
    expect(result.result.result.sitemap).toEqual([`${origin}/about`]);
  });
  it("executes the original scorer rather than synthesizing model scores", () => {
    const result = run("scripts/citability_scorer.py");
    expect(result.status, result.stderr).toBe(0);
    expect(result.result.result.total_blocks_analyzed).toBeGreaterThan(0);
    expect(result.result.result.all_blocks[0].total_score).toBeGreaterThan(0);
  });
  it("generates actual llms files and excludes external links", () => {
    const result = run("scripts/llmstxt_generator.py");
    expect(result.status, result.stderr).toBe(0);
    expect(result.llms).toContain("# Fixture Company");
    expect(result.llms).toContain("[About us](https://example.com/about)");
    expect(result.llms).not.toContain("169.254.169.254");
  });
  it("executes the config loader with its relative bundled dependency", () => {
    const result = run("white-label/brand_config.py");
    expect(result.status, result.stderr).toBe(0);
    expect(result.result.result.colors.primary).toBeTruthy();
  });
  it("fails instead of reporting success when the homepage was not collected", () => {
    const result = run("scripts/citability_scorer.py", { origin, snapshots: {} } as typeof evidence);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Not collected");
  });
});
