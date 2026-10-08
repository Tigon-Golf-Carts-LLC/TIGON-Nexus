import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";

export async function renderSalesPdf(data: { target: string; createdAt: string; report: string }): Promise<Buffer> {
  let root = process.cwd();
  while (!existsSync(resolve(root, "artifacts/api-server/python/sales_report_pdf.py")) && dirname(root) !== root) root = dirname(root);
  return new Promise((resolveDone, reject) => {
    const child = spawn("python", [resolve(root, "artifacts/api-server/python/sales_report_pdf.py")], { stdio: ["pipe", "pipe", "ignore"] });
    const chunks: Buffer[] = [];
    let bytes = 0;
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("PDF rendering timed out")); }, 30000);
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 8_000_000) { child.kill("SIGKILL"); return; }
      chunks.push(chunk);
    });
    child.on("error", error => { clearTimeout(timer); reject(error); });
    child.stdin.on("error", () => {});
    child.on("close", code => {
      clearTimeout(timer);
      const output = Buffer.concat(chunks);
      if (code === 0 && output.subarray(0, 5).toString() === "%PDF-") resolveDone(output);
      else reject(new Error("PDF rendering failed"));
    });
    child.stdin.end(JSON.stringify(data));
  });
}
