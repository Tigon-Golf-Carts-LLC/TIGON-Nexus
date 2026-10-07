import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ download: vi.fn(), save: vi.fn(), remove: vi.fn() }));
vi.mock("./backupStorage", () => ({ storageClient: { bucket: () => ({ file: () => ({ download: mocks.download, save: mocks.save, delete: mocks.remove }) }) } }));
vi.mock("@workspace/db", () => ({ db: {}, nexusSkillsTable: {} }));
import { readToolkitBrand, saveToolkitBrand, resetToolkitBrand } from "./nexusSkills";

describe("durable agency brand configuration", () => {
  afterEach(() => vi.unstubAllEnvs());
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("PRIVATE_OBJECT_DIR", "/fixture/private");
  });
  it("saves only validated JSON and reads the same revision after reload", async () => {
    const saved = await saveToolkitBrand({ name: "Agency fixture", colors: { primary: "#123456" } });
    expect(mocks.save).toHaveBeenCalledWith(saved.configJson, { resumable: false, contentType: "application/json" });
    mocks.download.mockResolvedValue([Buffer.from(saved.configJson)]);
    expect(await readToolkitBrand()).toEqual(saved);
    expect(saved.source).toBe("agency");
  });
  it("uses the example only for missing objects, not storage errors or corrupted config", async () => {
    mocks.download.mockRejectedValueOnce({ code: 404 });
    expect((await readToolkitBrand()).source).toBe("bundled-example");
    mocks.download.mockRejectedValueOnce(new Error("Storage unavailable"));
    await expect(readToolkitBrand()).rejects.toThrow("Storage unavailable");
    mocks.download.mockResolvedValueOnce([Buffer.from('{"colors":{"primary":4}}')]);
    await expect(readToolkitBrand()).rejects.toThrow();
  });
  it("rejects invalid saves without writing and supports reset", async () => {
    await expect(saveToolkitBrand({ name: 3 } as never)).rejects.toThrow();
    expect(mocks.save).not.toHaveBeenCalled();
    await resetToolkitBrand();
    expect(mocks.remove).toHaveBeenCalledWith({ ignoreNotFound: true });
  });
});
