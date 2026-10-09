import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A private cluster, not a database on DATABASE_URL. Requires initdb/pg_ctl on
 * PATH and a non-root user. No TCP listener and no app credentials are used.
 */
export function disposablePostgres() {
  const directory = mkdtempSync(join(tmpdir(), "provision-pg-"));
  const data = join(directory, "data");
  let started = false;
  const stop = () => {
    if (started) {
      execFileSync("pg_ctl", ["-D", data, "-m", "immediate", "-w", "stop"], { stdio: "pipe" });
      started = false;
    }
    rmSync(directory, { recursive: true, force: true });
  };
  try {
    execFileSync("initdb", ["-D", data, "-U", "test_runner", "-A", "trust", "--no-locale"], { stdio: "pipe" });
    execFileSync("pg_ctl", [
      "-D", data, "-l", join(directory, "server.log"),
      "-o", `-F -k ${directory} -c listen_addresses=''`, "-w", "start",
    ], { stdio: "pipe" });
    started = true;
    return {
      url: `postgresql://test_runner@localhost/postgres?host=${encodeURIComponent(directory)}`,
      stop,
    };
  } catch (error) {
    stop();
    throw error;
  }
}
