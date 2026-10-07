import { describe, expect, it } from "vitest";
import { canApprove, isStale, nexusReply, validateWav, type Proposal } from "./nexusPolicy";

const proposal: Proposal = {
  id: "test", kind: "resolve_alert", action: { kind: "resolve_alert", alertId: 1 },
  description: "Resolve", before: { status: "open" }, after: { status: "resolved" },
  status: "pending", expiresAt: "2030-01-01T00:00:00.000Z",
};
describe("NEXUS approval policy", () => {
  it("allows analysts and admins only", () => {
    expect(canApprove("admin")).toBe(true);
    expect(canApprove("analyst")).toBe(true);
    for (const role of ["viewer", "user", "", undefined]) expect(canApprove(role)).toBe(false);
  });
  it("rejects arbitrary commands and extra action fields", () => {
    expect(nexusReply.safeParse({ reply: "Do it", action: { kind: "shell", command: "ls" } }).success).toBe(false);
    expect(nexusReply.safeParse({ reply: "Do it", action: { kind: "resolve_alert", alertId: 1, sql: "DELETE" } }).success).toBe(false);
  });
  it("accepts only bounded target-specific proposals", () => {
    expect(nexusReply.safeParse({ reply: "Review", action: { kind: "update_website_strategy", websiteId: 1, strategyNotes: "Updated" } }).success).toBe(true);
    expect(nexusReply.safeParse({ reply: "Review", action: { kind: "update_website_strategy", websiteId: -1, strategyNotes: "x" } }).success).toBe(false);
    expect(nexusReply.safeParse({ reply: "Review", action: { kind: "update_website_strategy", websiteId: 1, strategyNotes: "x".repeat(10001) } }).success).toBe(false);
  });
  it("detects expired proposals and changed records", () => {
    expect(isStale(proposal, { status: "open" }, Date.parse("2029-01-01"))).toBe(false);
    expect(isStale(proposal, { status: "resolved" }, Date.parse("2029-01-01"))).toBe(true);
    expect(isStale(proposal, { status: "open" }, Date.parse("2031-01-01"))).toBe(true);
  });
  it("permits normal advice without a proposed mutation", () => {
    expect(nexusReply.safeParse({ reply: "Here is an analysis", action: null }).success).toBe(true);
  });
  it("ignores JSONB object key order but not changed values", () => {
    const p = { ...proposal, before: { domain: "test.example", websiteId: 12, strategyNotes: "baseline" } };
    expect(isStale(p, { websiteId: 12, domain: "test.example", strategyNotes: "baseline" }, Date.parse("2029-01-01"))).toBe(false);
    expect(isStale(p, { websiteId: 12, domain: "test.example", strategyNotes: "changed" }, Date.parse("2029-01-01"))).toBe(true);
    expect(isStale({ ...p, expiresAt: "invalid" }, p.before)).toBe(true);
  });
});
describe("NEXUS voice input", () => {
  function wav() {
    const b = Buffer.alloc(44 + 48000);
    b.write("RIFF"); b.writeUInt32LE(b.length - 8, 4); b.write("WAVE", 8);
    b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
    b.writeUInt16LE(1, 22); b.writeUInt32LE(24000, 24); b.writeUInt32LE(48000, 28);
    b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
    b.write("data", 36); b.writeUInt32LE(b.length - 44, 40); return b;
  }
  it("accepts the UI's PCM WAV format", () => { expect(() => validateWav(wav().toString("base64"))).not.toThrow(); });
  it("rejects malformed or oversized audio", () => {
    expect(() => validateWav("not wav")).toThrow();
    expect(() => validateWav(Buffer.alloc(4_000_001).toString("base64"))).toThrow();
    const invalid = wav(); invalid.writeUInt32LE(9000000, 40);
    expect(() => validateWav(invalid.toString("base64"))).toThrow();
  });
});
