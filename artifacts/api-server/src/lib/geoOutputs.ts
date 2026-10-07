import { randomUUID } from "node:crypto";
import { storageClient } from "./backupStorage";

export type GeoOutput = { id: string; name: string; size: number; storagePath: string };
function outputFile(path: string) {
  const base = process.env.PRIVATE_OBJECT_DIR?.replace(/\/$/, "");
  if (!base || !path.startsWith(`${base}/geo-outputs/`)) throw new Error("Invalid GEO output storage path");
  const [bucket, ...parts] = path.replace(/^\//, "").split("/");
  return storageClient.bucket(bucket).file(parts.join("/"));
}
export async function saveGeoOutput(name: string, bytes: Buffer): Promise<GeoOutput> {
  const base = process.env.PRIVATE_OBJECT_DIR?.replace(/\/$/, "");
  if (!base) throw new Error("Private App Storage is not configured");
  const id = randomUUID();
  const storagePath = `${base}/geo-outputs/${id}`;
  await outputFile(storagePath).save(bytes, { resumable: false, contentType: "application/octet-stream" });
  return { id, name: name.split(/[\\/]/).pop()!.replace(/[^a-zA-Z0-9_. -]/g, "_").slice(0, 180) || "output.bin", size: bytes.length, storagePath };
}
export async function readGeoOutput(output: GeoOutput) {
  const [bytes] = await outputFile(output.storagePath).download();
  return bytes;
}
export async function deleteGeoOutput(output: GeoOutput) {
  await outputFile(output.storagePath).delete({ ignoreNotFound: true });
}
export function outputsFromExecution(execution: unknown): GeoOutput[] {
  if (Array.isArray(execution)) return execution.flatMap(outputsFromExecution);
  if (!execution || typeof execution !== "object") return [];
  const outputs = (execution as { outputs?: GeoOutput[] }).outputs;
  return Array.isArray(outputs) ? outputs : [];
}
