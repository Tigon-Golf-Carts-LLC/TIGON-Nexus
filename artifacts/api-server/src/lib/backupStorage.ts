import { Storage } from "@google-cloud/storage";

/**
 * Durable off-disk storage for database backup dumps (Replit App Storage /
 * Google Cloud Storage). The workspace/deployment disk is ephemeral — in
 * production (autoscale) the local .backups directory is wiped on every new
 * instance — so every verified dump is also uploaded to the private object
 * storage bucket. `backup_runs.storagePath` records the durable copy.
 *
 * Authentication uses the Replit sidecar (same mechanism as the object-storage
 * template); do not replace with key files.
 */

const REPLIT_SIDECAR_ENDPOINT = "http://127.0.0.1:1106";

export const storageClient = new Storage({
  credentials: {
    audience: "replit",
    subject_token_type: "access_token",
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: "external_account",
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: {
        type: "json",
        subject_token_field_name: "access_token",
      },
    },
    universe_domain: "googleapis.com",
  },
  projectId: "",
});

/**
 * Object storage is considered configured when PRIVATE_OBJECT_DIR is set.
 * Tests (and local environments without a bucket) can hard-disable uploads
 * with BACKUP_OBJECT_STORAGE=off.
 */
export function backupStorageEnabled(): boolean {
  if (process.env.BACKUP_OBJECT_STORAGE === "off") return false;
  return Boolean(process.env.PRIVATE_OBJECT_DIR);
}

function parseObjectPath(fullPath: string): {
  bucketName: string;
  objectName: string;
} {
  const trimmed = fullPath.startsWith("/") ? fullPath.slice(1) : fullPath;
  const idx = trimmed.indexOf("/");
  if (idx <= 0) {
    throw new Error(`Invalid object storage path: ${fullPath}`);
  }
  return {
    bucketName: trimmed.slice(0, idx),
    objectName: trimmed.slice(idx + 1),
  };
}

function backupObjectPath(fileName: string): string {
  const dir = process.env.PRIVATE_OBJECT_DIR;
  if (!dir) {
    throw new Error(
      "PRIVATE_OBJECT_DIR is not set — object storage bucket is not configured",
    );
  }
  const base = dir.endsWith("/") ? dir.slice(0, -1) : dir;
  return `${base}/backups/${fileName}`;
}

/**
 * Upload a local dump file to the private bucket. Returns the storage path
 * (`/<bucket>/<object>`) recorded on the backup_runs row. Verifies the
 * uploaded object exists and matches the local file size before returning.
 */
export async function uploadBackupToStorage(
  localFilePath: string,
  fileName: string,
  localSizeBytes: number,
): Promise<string> {
  const storagePath = backupObjectPath(fileName);
  const { bucketName, objectName } = parseObjectPath(storagePath);
  const bucket = storageClient.bucket(bucketName);
  await bucket.upload(localFilePath, {
    destination: objectName,
    resumable: false,
    metadata: { contentType: "application/octet-stream" },
  });

  // Confirm the durable copy is really there and complete.
  const [metadata] = await bucket.file(objectName).getMetadata();
  const remoteSize = Number(metadata.size);
  if (!Number.isFinite(remoteSize) || remoteSize !== localSizeBytes) {
    throw new Error(
      `Uploaded object size mismatch (local ${localSizeBytes}, remote ${String(metadata.size)})`,
    );
  }
  return storagePath;
}

/** Download a durable dump back onto local disk (e.g. after an instance restart). */
export async function downloadBackupFromStorage(
  storagePath: string,
  destFilePath: string,
): Promise<void> {
  const { bucketName, objectName } = parseObjectPath(storagePath);
  await storageClient
    .bucket(bucketName)
    .file(objectName)
    .download({ destination: destFilePath });
}

/** Delete a durable dump (retention pruning). Missing objects are ignored. */
export async function deleteBackupFromStorage(
  storagePath: string,
): Promise<void> {
  const { bucketName, objectName } = parseObjectPath(storagePath);
  await storageClient
    .bucket(bucketName)
    .file(objectName)
    .delete({ ignoreNotFound: true });
}
