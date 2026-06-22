import { describe, it, expect } from "vitest";
import { isBlockedIp, assertSafeUrl, validatingLookup, SsrfError } from "./sitemapService";

describe("isBlockedIp", () => {
  it("blocks IPv4 loopback, link-local, and private ranges", () => {
    expect(isBlockedIp("127.0.0.1")).toBe(true);
    expect(isBlockedIp("169.254.169.254")).toBe(true); // cloud metadata
    expect(isBlockedIp("10.0.0.1")).toBe(true);
    expect(isBlockedIp("172.16.5.4")).toBe(true);
    expect(isBlockedIp("192.168.1.1")).toBe(true);
    expect(isBlockedIp("100.64.0.1")).toBe(true); // CGNAT
    expect(isBlockedIp("0.0.0.0")).toBe(true);
  });

  it("blocks IPv6 loopback, unique-local, and link-local", () => {
    expect(isBlockedIp("::1")).toBe(true);
    expect(isBlockedIp("fc00::1")).toBe(true);
    expect(isBlockedIp("fd12::1")).toBe(true);
    expect(isBlockedIp("fe80::1")).toBe(true);
    expect(isBlockedIp("::ffff:127.0.0.1")).toBe(true); // IPv4-mapped loopback
  });

  it("blocks non-canonical IPv6 loopback and mapped forms (bypass attempts)", () => {
    expect(isBlockedIp("0:0:0:0:0:0:0:1")).toBe(true); // uncompressed ::1
    expect(isBlockedIp("::ffff:7f00:1")).toBe(true); // hex IPv4-mapped 127.0.0.1
    expect(isBlockedIp("::ffff:a9fe:a9fe")).toBe(true); // hex mapped 169.254.169.254
    expect(isBlockedIp("::127.0.0.1")).toBe(true); // IPv4-compatible loopback
    expect(isBlockedIp("0:0:0:0:0:ffff:7f00:0001")).toBe(true); // fully expanded mapped
  });

  it("allows public IPv4 and IPv6 addresses", () => {
    expect(isBlockedIp("1.1.1.1")).toBe(false);
    expect(isBlockedIp("8.8.8.8")).toBe(false);
    expect(isBlockedIp("2606:4700:4700::1111")).toBe(false);
  });

  it("blocks unparseable input defensively", () => {
    expect(isBlockedIp("not-an-ip")).toBe(true);
  });
});

describe("assertSafeUrl", () => {
  it("rejects non-http(s) protocols", async () => {
    await expect(assertSafeUrl("file:///etc/passwd")).rejects.toBeInstanceOf(SsrfError);
    await expect(assertSafeUrl("ftp://example.com/x")).rejects.toBeInstanceOf(SsrfError);
    await expect(assertSafeUrl("gopher://example.com")).rejects.toBeInstanceOf(SsrfError);
  });

  it("rejects URLs that target non-public IP literals", async () => {
    await expect(assertSafeUrl("http://127.0.0.1/sitemap.xml")).rejects.toBeInstanceOf(SsrfError);
    await expect(assertSafeUrl("http://169.254.169.254/latest/meta-data/")).rejects.toBeInstanceOf(SsrfError);
    await expect(assertSafeUrl("http://192.168.0.5/")).rejects.toBeInstanceOf(SsrfError);
    await expect(assertSafeUrl("http://[::1]/")).rejects.toBeInstanceOf(SsrfError);
  });

  it("rejects malformed URLs", async () => {
    await expect(assertSafeUrl("not a url")).rejects.toBeInstanceOf(SsrfError);
  });

  it("allows a public IP literal over http/https", async () => {
    await expect(assertSafeUrl("https://1.1.1.1/sitemap.xml")).resolves.toBeInstanceOf(URL);
  });
});

describe("validatingLookup (connection-time IP enforcement)", () => {
  // The connection dispatcher resolves through validatingLookup, so a hostname
  // that resolves to a private IP is rejected at connect time — this is the
  // defense that closes the DNS-rebinding/TOCTOU window.
  it("errors when a hostname resolves to a non-public IP", async () => {
    const err = await new Promise<unknown>((resolve) => {
      validatingLookup("localhost", { all: true }, (e) => resolve(e));
    });
    expect(err).toBeInstanceOf(SsrfError);
  });
});
