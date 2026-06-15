import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // pg_dump / pg_restore / CREATE DATABASE can be slow; give them room.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
