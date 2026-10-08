import { describe, expect, it } from "vitest";
import { voiceModelError } from "./voiceModelError";

describe("voice model initialization diagnostics", () => {
  it("preserves the worker failure instead of hiding it", () => {
    expect(voiceModelError({ error: "RuntimeError: memory access out of bounds" }))
      .toContain("Details: RuntimeError: memory access out of bounds");
  });
  it("gives storage guidance", () => {
    expect(voiceModelError({ error: "IndexedDB access denied" })).toContain("Allow site storage");
  });
  it("removes potentially sensitive download URLs", () => {
    const result = voiceModelError({ error: "fetch https://example.test/model?token=private failed" });
    expect(result).not.toContain("private");
    expect(result).toContain("[model URL]");
    expect(result).toContain("Check your connection");
  });
  it("handles missing errors and bounds oversized worker messages", () => {
    expect(voiceModelError(null)).toContain("share this error");
    expect(voiceModelError({ error: "a".repeat(5000) }).length).toBeLessThan(600);
  });
});
