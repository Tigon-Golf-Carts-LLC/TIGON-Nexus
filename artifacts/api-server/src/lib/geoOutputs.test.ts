import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ save: vi.fn(), download: vi.fn(), delete: vi.fn() }));
vi.mock("./backupStorage", () => ({ storageClient: { bucket: () => ({ file: () => mocks }) } }));
import { saveGeoOutput, readGeoOutput, outputsFromExecution } from "./geoOutputs";

describe("durable output metadata", () => {
  beforeEach(() => {
    vi.stubEnv("PRIVATE_OBJECT_DIR", "/test-bucket/private");
    mocks.save.mockReset().mockResolvedValue(undefined);
    mocks.download.mockReset().mockResolvedValue([Buffer.from("data")]);
  });
  it("stores bytes outside the database and supports downloads after serializing run metadata", async () => {
    const output = await saveGeoOutput("/mnt/data/report.html", Buffer.from("data"));
    expect(output.name).toBe("report.html");
    expect(output.size).toBe(4);
    expect(output.storagePath).toMatch(/^\/test-bucket\/private\/geo-outputs\//);
    const reloaded = JSON.parse(JSON.stringify([{ outputs: [output], commands: [] }]));
    expect(await readGeoOutput(outputsFromExecution(reloaded)[0])).toEqual(Buffer.from("data"));
    expect(outputsFromExecution([{ stdout: "legacy command" }])).toEqual([]);
  });
  it("rejects storage paths outside the output namespace", async () => {
    await expect(readGeoOutput({ id: "bad", name: "bad", size: 0, storagePath: "/other-bucket/private/key" })).rejects.toThrow("Invalid");
    expect(mocks.download).not.toHaveBeenCalled();
  });
});
