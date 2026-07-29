import { describe, it, expect } from "vitest";
import { escapeCsvCell } from "./backupService";

describe("escapeCsvCell", () => {
  describe("null / undefined inputs", () => {
    it("returns empty string for null", () => {
      expect(escapeCsvCell(null)).toBe("");
    });

    it("returns empty string for undefined", () => {
      expect(escapeCsvCell(undefined)).toBe("");
    });
  });

  describe("plain values", () => {
    it("returns plain string unchanged", () => {
      expect(escapeCsvCell("hello world")).toBe("hello world");
    });

    it("converts a number to its string representation", () => {
      expect(escapeCsvCell(42)).toBe("42");
    });

    it("converts boolean true to 'true'", () => {
      expect(escapeCsvCell(true)).toBe("true");
    });

    it("converts boolean false to 'false'", () => {
      expect(escapeCsvCell(false)).toBe("false");
    });

    it("returns empty string for empty string input", () => {
      expect(escapeCsvCell("")).toBe("");
    });
  });

  describe("CSV quoting — commas, double-quotes, newlines", () => {
    it("wraps a value containing a comma in double quotes", () => {
      expect(escapeCsvCell("foo,bar")).toBe('"foo,bar"');
    });

    it("wraps a value containing a double-quote in double quotes and escapes it", () => {
      expect(escapeCsvCell('say "hello"')).toBe('"say ""hello"""');
    });

    it("wraps a value containing a newline in double quotes", () => {
      expect(escapeCsvCell("line1\nline2")).toBe('"line1\nline2"');
    });

    it("wraps a value containing a carriage-return+newline in double quotes", () => {
      expect(escapeCsvCell("line1\r\nline2")).toBe('"line1\r\nline2"');
    });
  });

  describe("formula injection prevention — injection-trigger prefix characters", () => {
    it("prefixes a cell starting with '=' with a single quote", () => {
      expect(escapeCsvCell("=SUM(A1:A10)")).toBe("'=SUM(A1:A10)");
    });

    it("prefixes a cell starting with '+' with a single quote", () => {
      expect(escapeCsvCell("+1234")).toBe("'+1234");
    });

    it("prefixes a cell starting with '-' with a single quote", () => {
      expect(escapeCsvCell("-1234")).toBe("'-1234");
    });

    it("prefixes a cell starting with '@' with a single quote", () => {
      expect(escapeCsvCell("@SUM")).toBe("'@SUM");
    });

    it("prefixes a cell starting with a tab character with a single quote", () => {
      expect(escapeCsvCell("\tcmd")).toBe("'\tcmd");
    });

    it("prefixes a cell starting with a carriage return with a single quote (and CSV-wraps because \\r triggers quoting)", () => {
      expect(escapeCsvCell("\rcmd")).toBe(`"'\rcmd"`);
    });

    it("does NOT prefix a cell that merely contains '=' in the middle", () => {
      expect(escapeCsvCell("a=b")).toBe("a=b");
    });
  });

  describe("injection prefix combined with CSV quoting", () => {
    it("prefixes with quote AND wraps in double-quotes when the value starts with '=' and contains a comma", () => {
      expect(escapeCsvCell("=cmd,arg")).toBe(`"'=cmd,arg"`);
    });

    it("prefixes with quote AND wraps in double-quotes when the value starts with '+' and contains a newline", () => {
      expect(escapeCsvCell("+foo\nbar")).toBe(`"'+foo\nbar"`);
    });

    it("escapes internal double-quotes after applying the injection prefix", () => {
      expect(escapeCsvCell('=say "hi"')).toBe(`"'=say ""hi"""`);
    });
  });
});
