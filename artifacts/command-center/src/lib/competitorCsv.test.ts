import { describe, it, expect } from "vitest";
import { parseCsvCells, parseCompetitorCsv } from "./competitorCsv";

describe("parseCsvCells", () => {
  it("splits simple rows and cells", () => {
    expect(parseCsvCells("a,b,c\nd,e,f")).toEqual([
      ["a", "b", "c"],
      ["d", "e", "f"],
    ]);
  });

  it("handles quoted fields with commas, doubled quotes, and embedded newlines", () => {
    const text = '"Smith, Inc.",https://smith.com\n"He said ""hi""","multi\nline"';
    expect(parseCsvCells(text)).toEqual([
      ["Smith, Inc.", "https://smith.com"],
      ['He said "hi"', "multi\nline"],
    ]);
  });

  it("handles CRLF line endings and a trailing row without newline", () => {
    expect(parseCsvCells("a,b\r\nc,d")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("drops blank and whitespace-only lines", () => {
    expect(parseCsvCells("a,b\n\n   ,  \nc,d\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("preserves empty cells inside otherwise non-empty rows", () => {
    expect(parseCsvCells("a,,c")).toEqual([["a", "", "c"]]);
  });
});

describe("parseCompetitorCsv", () => {
  it("parses headerless rows positionally (name,url,location,state)", () => {
    const { rows, badLines } = parseCompetitorCsv(
      "Alpha,alphacarts.com,Tampa,Florida\nBeta,betacarts.com",
    );
    expect(badLines).toBe(0);
    expect(rows).toEqual([
      { name: "Alpha", url: "alphacarts.com", location: "Tampa", state: "Florida" },
      { name: "Beta", url: "betacarts.com", location: null, state: null },
    ]);
  });

  it("detects a header row and respects reordered columns", () => {
    const text = "state,url,name,location\nFlorida,https://a.com,Alpha,Tampa";
    const { rows, badLines } = parseCompetitorCsv(text);
    expect(badLines).toBe(0);
    expect(rows).toEqual([
      { name: "Alpha", url: "https://a.com", location: "Tampa", state: "Florida" },
    ]);
  });

  it("handles a header with missing optional columns", () => {
    const { rows } = parseCompetitorCsv("name,url\nAlpha,a.com");
    expect(rows).toEqual([{ name: "Alpha", url: "a.com", location: null, state: null }]);
  });

  it("is case/whitespace-insensitive when detecting the header", () => {
    const { rows } = parseCompetitorCsv(" Name , URL \nAlpha,a.com");
    expect(rows).toEqual([{ name: "Alpha", url: "a.com", location: null, state: null }]);
  });

  it("counts rows missing name or url as badLines", () => {
    const { rows, badLines } = parseCompetitorCsv(
      "name,url\nAlpha,a.com\n,missingname.com\nNo URL,\n  ,  ,x",
    );
    expect(rows).toHaveLength(1);
    expect(badLines).toBe(3);
  });

  it("returns empty results for empty input", () => {
    expect(parseCompetitorCsv("")).toEqual({ rows: [], badLines: 0 });
  });

  it("keeps quoted commas inside names intact", () => {
    const { rows } = parseCompetitorCsv('"Carts, LLC",https://carts.com,"St. Pete, FL",Florida');
    expect(rows).toEqual([
      { name: "Carts, LLC", url: "https://carts.com", location: "St. Pete, FL", state: "Florida" },
    ]);
  });
});
