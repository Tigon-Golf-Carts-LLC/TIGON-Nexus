import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  create: vi.fn(), upload: vi.fn(), remove: vi.fn(), metadata: vi.fn(), download: vi.fn(),
  save: vi.fn(), deleteOutput: vi.fn(), models: vi.fn(), brand: vi.fn(),
}));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    models = { list: mocks.models };
    beta = { files: { upload: mocks.upload, delete: mocks.remove, retrieveMetadata: mocks.metadata, download: mocks.download }, messages: { create: mocks.create } };
  },
  toFile: vi.fn(async (_data, name) => ({ name })),
}));
vi.mock("./geoOutputs", () => ({ saveGeoOutput: mocks.save, deleteGeoOutput: mocks.deleteOutput }));
vi.mock("./nexusSkills", () => ({ readToolkitBrand: mocks.brand }));
vi.mock("@workspace/integrations-anthropic-ai", () => ({ anthropic: {} }));
import { executeHostedSkill } from "./geoModels";
import { brandState } from "./toolkitBrand";

const success = (stdout = "NEXUS_TOOLKIT_COMPLETED", returnCode = 0) => ({
  stop_reason: "end_turn",
  content: [
    { type: "server_tool_use", name: "bash_code_execution", input: { command: "python nexus-runner.py" } },
    { type: "bash_code_execution_tool_result", content: {
      type: "bash_code_execution_result", stdout, stderr: "", return_code: returnCode,
      content: [{ type: "bash_code_execution_output", file_id: "generated-result" }, { type: "bash_code_execution_output", file_id: "generated-license" }, { type: "bash_code_execution_output", file_id: "generated-report" }],
    } },
    { type: "text", text: "Executed the utility using snapshots." },
  ],
});

describe("hosted toolkit execution and durable outputs", () => {
  beforeEach(() => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-only");
    vi.resetAllMocks();
    let upload = 0;
    mocks.upload.mockImplementation(async () => ({ id: `uploaded-${++upload}` }));
    mocks.models.mockResolvedValue({});
    mocks.brand.mockResolvedValue(brandState());
    mocks.remove.mockResolvedValue({});
    mocks.deleteOutput.mockResolvedValue({});
    mocks.metadata.mockImplementation(async (id) => ({ filename: id === "generated-result" ? "result.json" : id === "generated-report" ? "report.html" : "LICENSE.txt", size_bytes: 2 }));
    mocks.download.mockImplementation(async () => new Response("{}"));
    mocks.save.mockImplementation(async (name, bytes) => ({ name, size: bytes.length, id: name, storagePath: `/private/geo-outputs/${name}` }));
    mocks.create.mockResolvedValue(success());
  });
  afterEach(() => vi.unstubAllEnvs());

  it("records the selected agency revision and requires downloadable merged branding", async () => {
    const brand = brandState({ name: "Hosted fixture" });
    mocks.brand.mockResolvedValue(brand);
    await expect(executeHostedSkill("brand_config.py", "", {}, "", "white-label/brand_config.py")).rejects.toThrow("required toolkit output");
    const response = success();
    const block = response.content[1].content;
    if (block && typeof block !== "string") block.content.push({ type: "bash_code_execution_output", file_id: "generated-brand" });
    mocks.create.mockResolvedValue(response);
    mocks.metadata.mockImplementation(async (id) => ({ filename: id === "generated-result" ? "result.json" : id === "generated-brand" ? "brand.json" : id === "generated-report" ? "report.html" : "LICENSE.txt", size_bytes: 2 }));
    const result = await executeHostedSkill("brand_config.py", "", {}, "", "white-label/brand_config.py");
    expect(result.report).toContain(brand.revision);
    expect(result.report).toContain("agency");
    expect(result.outputs.map((f) => f.name)).toContain("brand.json");
  });

  it("packages multiple files, persists provider outputs before deleting temporary files", async () => {
    const result = await executeHostedSkill("fetch_page.py", "unused", { origin: "https://example.com" }, "", "scripts/fetch_page.py");
    expect(mocks.upload).toHaveBeenCalledTimes(3);
    expect(result.outputs.map((f) => f.name)).toEqual(["result.json", "LICENSE.txt", "report.html"]);
    expect(mocks.remove).toHaveBeenCalledTimes(6);
    expect(mocks.deleteOutput).not.toHaveBeenCalled();
    expect(mocks.save.mock.invocationCallOrder[1]).toBeLessThan(mocks.remove.mock.invocationCallOrder[0]);
  });
  it("rejects unsupported utilities before any provider call", async () => {
    await expect(executeHostedSkill("brand_scanner.py", "", {}, "", "scripts/brand_scanner.py")).rejects.toThrow("Unsupported");
    expect(mocks.upload).not.toHaveBeenCalled();
  });
  it("does not accept a success narrative without real runner completion", async () => {
    mocks.create.mockResolvedValue(success("I believe this worked"));
    await expect(executeHostedSkill("fetch_page.py", "", {}, "", "scripts/fetch_page.py")).rejects.toThrow("did not finish");
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("fails nonzero execution rather than saving a misleading report", async () => {
    mocks.create.mockResolvedValue(success("", 1));
    await expect(executeHostedSkill("fetch_page.py", "", {}, "", "scripts/fetch_page.py")).rejects.toThrow("non-zero");
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("cleans persisted partial files if a later output exceeds the size budget", async () => {
    mocks.metadata.mockResolvedValueOnce({ filename: "result.json", size_bytes: 2 }).mockResolvedValueOnce({ filename: "large.pdf", size_bytes: 11_000_000 });
    await expect(executeHostedSkill("fetch_page.py", "", {}, "", "scripts/fetch_page.py")).rejects.toThrow("download limits");
    expect(mocks.deleteOutput).toHaveBeenCalledOnce();
    expect(mocks.remove).toHaveBeenCalledTimes(6);
  });
  it("requires both generated llms files rather than just a text report", async () => {
    await expect(executeHostedSkill("llmstxt_generator.py", "", {}, "", "scripts/llmstxt_generator.py")).rejects.toThrow("all required");
    expect(mocks.deleteOutput).toHaveBeenCalledTimes(3);
  });
  it("continues a paused container and collects outputs across turns", async () => {
    mocks.create.mockResolvedValueOnce({ ...success(), stop_reason: "pause_turn", container: { id: "container-1" } }).mockResolvedValueOnce({ stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] });
    const result = await executeHostedSkill("fetch_page.py", "", {}, "", "scripts/fetch_page.py");
    expect(mocks.create.mock.calls[1][0].container).toBe("container-1");
    expect(result.outputs).toHaveLength(3);
  });
});
