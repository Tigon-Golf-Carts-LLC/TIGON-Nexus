import { describe, it, expect } from "vitest";
import { escapeCell } from "./exportCsv";

describe("escapeCell (client-side CSV export injection guard)", () => {
  describe("null / undefined inputs", () => {
    it("returns empty string for null", () => {
      expect(escapeCell(null)).toBe("");
    });

    it("returns empty string for undefined", () => {
      expect(escapeCell(undefined)).toBe("");
    });
  });

  describe("plain values", () => {
    it("returns plain string unchanged", () => {
      expect(escapeCell("hello world")).toBe("hello world");
    });

    it("converts a number to its string representation", () => {
      expect(escapeCell(42)).toBe("42");
    });

    it("converts boolean true to 'true'", () => {
      expect(escapeCell(true)).toBe("true");
    });

    it("converts boolean false to 'false'", () => {
      expect(escapeCell(false)).toBe("false");
    });

    it("returns empty string for empty string input", () => {
      expect(escapeCell("")).toBe("");
    });
  });

  describe("CSV quoting — commas, double-quotes, newlines", () => {
    it("wraps a value containing a comma in double quotes", () => {
      expect(escapeCell("foo,bar")).toBe('"foo,bar"');
    });

    it("wraps a value containing a double-quote in double quotes and escapes it", () => {
      expect(escapeCell('say "hello"')).toBe('"say ""hello"""');
    });

    it("wraps a value containing a newline in double quotes", () => {
      expect(escapeCell("line1\nline2")).toBe('"line1\nline2"');
    });

    it("wraps a value containing a carriage-return+newline in double quotes", () => {
      expect(escapeCell("line1\r\nline2")).toBe('"line1\r\nline2"');
    });
  });

  describe("formula injection prevention — injection-trigger prefix characters", () => {
    it("prefixes a cell starting with '=' with a single quote", () => {
      expect(escapeCell("=SUM(A1:A10)")).toBe("'=SUM(A1:A10)");
    });

    it("prefixes a cell starting with '+' with a single quote", () => {
      expect(escapeCell("+1234")).toBe("'+1234");
    });

    it("prefixes a cell starting with '-' with a single quote", () => {
      expect(escapeCell("-1234")).toBe("'-1234");
    });

    it("prefixes a cell starting with '@' with a single quote", () => {
      expect(escapeCell("@SUM")).toBe("'@SUM");
    });

    it("prefixes a cell starting with a tab character with a single quote", () => {
      expect(escapeCell("\tcmd")).toBe("'\tcmd");
    });

    it("prefixes a cell starting with a carriage return (and CSV-wraps because \\r triggers quoting)", () => {
      expect(escapeCell("\rcmd")).toBe(`"'\rcmd"`);
    });

    it("does NOT prefix a cell that merely contains '=' in the middle", () => {
      expect(escapeCell("a=b")).toBe("a=b");
    });
  });

  describe("injection prefix combined with CSV quoting", () => {
    it("prefixes with quote AND wraps when the value starts with '=' and contains a comma", () => {
      expect(escapeCell("=cmd,arg")).toBe(`"'=cmd,arg"`);
    });

    it("prefixes with quote AND wraps when the value starts with '+' and contains a newline", () => {
      expect(escapeCell("+foo\nbar")).toBe(`"'+foo\nbar"`);
    });

    it("escapes internal double-quotes after applying the injection prefix", () => {
      expect(escapeCell('=say "hi"')).toBe(`"'=say ""hi"""`);
    });
  });

  describe("realistic website-metrics fields", () => {
    it("blocks an injectable website name starting with '='", () => {
      expect(escapeCell("=HYPERLINK(\"http://evil.example\",\"click\")")).toBe(
        `"'=HYPERLINK(""http://evil.example"",""click"")"`
      );
    });

    it("blocks an injectable domain starting with '+'", () => {
      expect(escapeCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    });

    it("blocks an injectable UTM tag starting with '-'", () => {
      expect(escapeCell("-2+3+cmd|' /C calc'!A0")).toBe(
        "'-2+3+cmd|' /C calc'!A0"
      );
    });

    it("blocks an injectable campaign name starting with '@'", () => {
      expect(escapeCell("@SUM(1+1)*cmd|' /C calc'!A0")).toBe(
        "'@SUM(1+1)*cmd|' /C calc'!A0"
      );
    });

    it("allows a normal domain name unchanged", () => {
      expect(escapeCell("tigongolfcarts-miami.com")).toBe(
        "tigongolfcarts-miami.com"
      );
    });

    it("allows a positive integer click count unchanged", () => {
      expect(escapeCell(12345)).toBe("12345");
    });
  });
});
