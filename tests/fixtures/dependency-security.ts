import { expect } from "bun:test";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

export function dependencySecurityProbe(source: string): void {
  // Keep synchronous parser regressions killable without timing individual calls.
  const child = spawnSync("node", ["--input-type=module", "--eval", source], {
    cwd: resolve(import.meta.dirname, "../.."),
    encoding: "utf8",
    timeout: 10_000,
    killSignal: "SIGKILL",
  });
  expect(child.error, child.stderr).toBeUndefined();
  expect(child.status, child.stderr).toBe(0);
}
