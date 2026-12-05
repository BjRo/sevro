import { semanticArguments } from "../../../examples/recipes/run-inputs";
import { afterEach, expect, test } from "bun:test";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  defined,
  fixtureCase,
  parseRunEvidence,
} from "../../fixtures/assertions";
import {
  createFixture,
  invoke,
  isolatedNativeHost,
} from "../../fixtures/cli-fixtures";
import { createTemporaryFixtures } from "../../fixtures/filesystem";

const roots: string[] = [];
const { temporaryFixture, cleanupTemporaryFixtures } =
  createTemporaryFixtures(roots);
afterEach(cleanupTemporaryFixtures);
const fixture = createFixture(roots);

async function graderFixture() {
  const { args, caseFile } = await fixture();
  const root = dirname(caseFile);
  const binRoot = await temporaryFixture(
    join(tmpdir(), "sevro-claude-graders-"),
  );
  const binary = join(binRoot, "claude");
  const home = join(root, "home");
  await mkdir(home);
  const definition = fixtureCase();
  definition.fixture = {
    kind: "generated",
    commits: [
      { message: "chore: initial", files: { "README.md": "fixture\n" } },
    ],
  };
  definition.checks.push({
    id: "semantic",
    grader: "sevro.semantic",
    configuration: { proposition: "The response says ready." },
  });
  await writeFile(caseFile, JSON.stringify(definition));
  await writeFile(
    binary,
    `#!${process.execPath}
const args = process.argv.slice(2);
const model = args[args.indexOf("--model") + 1];
const effort = args[args.indexOf("--effort") + 1];
if (process.env.CLAUDE_CODE_OAUTH_TOKEN !== "SYNTHETIC_GRADER_TOKEN") process.exit(9);
const semantic = model === "semantic-model" && effort === "high";
const advisory = model === "advisory-model" && effort === "low";
const candidate = model === "candidate-model" && effort === "medium";
const result = candidate ? "ready" : semantic ? { checks: [{ id: "semantic", verdict: "pass", reason: "The response says ready." }] } : advisory ? { verdict: "pass", overallScore: 5, dimensions: { correctness: 5, maintainability: 5, testQuality: 5, scopeDiscipline: 5 }, strengths: [], weaknesses: [], summary: "Synthetic review" } : null;
if (!result) process.exit(10);
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: candidate ? result : JSON.stringify(result) }));
`,
    { mode: 0o700 },
  );
  return { args, root, home, binary };
}

test("Claude semantic and advisory graders run without Codex and retain their routes", async () => {
  if (!isolatedNativeHost) return;
  const { args, root, home, binary } = await graderFixture();
  const run = await invoke(
    [
      ...args.filter(
        (value, index) =>
          value !== "--adapter-module" &&
          args[index - 1] !== "--adapter-module",
      ),
      "--host",
      "claude",
      "--model",
      "candidate-model",
      "--effort",
      "medium",
      "--semantic-host",
      "claude",
      "--semantic-model",
      "semantic-model",
      "--semantic-effort",
      "high",
      "--advisory-host",
      "claude",
      "--advisory-model",
      "advisory-model",
      "--advisory-effort",
      "low",
      "--claude-bin",
      binary,
    ],
    "pass",
    {
      HOME: home,
      CLAUDE_CONFIG_DIR: join(home, ".claude"),
      CODEX_HOME: join(root, "missing-codex"),
      PATH: "/usr/bin:/bin",
      CLAUDE_CODE_OAUTH_TOKEN: "SYNTHETIC_GRADER_TOKEN",
      ANTHROPIC_API_KEY: "",
      OPENAI_API_KEY: "",
      CODEX_API_KEY: "",
    },
  );
  expect(run.code, run.stderr + run.stdout).toBe(0);
  expect(run.result.task.verdict).toBe("passed");
  const evidence = parseRunEvidence(
    await readFile(defined(run.result.evidencePath), "utf8"),
  );
  expect(evidence.configuration.resolved).toMatchObject({
    semantic: {
      host: "sevro.host.claude",
      model: "semantic-model",
      effort: "high",
      executable: await realpath(binary),
    },
    advisory: {
      host: "sevro.host.claude",
      model: "advisory-model",
      effort: "low",
      executable: await realpath(binary),
    },
    agentConcurrencyLimit: null,
  });
  expect(defined(defined(evidence.trials[0]).advisoryReview).status).toBe(
    "completed",
  );
  expect(JSON.stringify(evidence)).not.toContain("SYNTHETIC_GRADER_TOKEN");
});

test("Claude grader validation requires each role's model and effort and excludes injected adapters", async () => {
  const { args, binary } = await graderFixture();
  for (const role of ["semantic", "advisory"]) {
    const base = [...args, `--${role}-host`, "claude", "--claude-bin", binary];
    const missingModel = await invoke(base);
    expect(missingModel.code).toBe(64);
    expect(missingModel.stderr).toContain(`--${role}-model`);
    const missingEffort = await invoke([...base, `--${role}-model`, "judge"]);
    expect(missingEffort.code).toBe(64);
    expect(missingEffort.stderr).toContain(`--${role}-effort`);
    const exclusive = await invoke([
      ...base,
      `--${role}-adapter-module`,
      "./unused.ts",
    ]);
    expect(exclusive.code).toBe(64);
    expect(exclusive.stderr).toContain("are exclusive");
  }
});

test("switching a saved grader host requires fresh model and effort while retaining other Claude roles", async () => {
  const { args, root, binary } = await graderFixture();
  const manifest = join(root, "run.json");
  await writeFile(
    manifest,
    JSON.stringify({
      format: "sevro.run.v1",
      settings: {
        "semantic-host": "codex",
        "semantic-model": "codex-judge",
        "semantic-effort": "high",
        "advisory-host": "claude",
        "advisory-model": "advisory-model",
        "advisory-effort": "low",
        "claude-bin": binary,
      },
    }),
  );
  const run = await invoke([
    ...args,
    "--run-manifest-file",
    manifest,
    "--semantic-host",
    "claude",
    "--dry",
  ]);
  expect(run.code).toBe(64);
  expect(run.stderr).toContain("--semantic-model");
  const dry = await invoke([
    ...args,
    "--run-manifest-file",
    manifest,
    "--semantic-host",
    "claude",
    "--semantic-model",
    "semantic-model",
    "--semantic-effort",
    "high",
    "--claude-project-settings",
    "--dry",
  ]);
  expect(dry.code, dry.stderr).toBe(0);
  const evidence = parseRunEvidence(
    await readFile(defined(dry.result.evidencePath), "utf8"),
  );
  expect(evidence.configuration.resolved).toMatchObject({
    claudeProjectSettings: true,
    semantic: { host: "sevro.host.claude", model: "semantic-model" },
    advisory: { host: "sevro.host.claude", model: "advisory-model" },
  });
});

test("the Claude semantic recipe selects a Claude grader without Codex options", () => {
  expect(
    semanticArguments({
      recipe: "semantic",
      route: "claude",
      dry: true,
      fail: false,
      goalsOnly: false,
    }),
  ).toEqual([
    "--semantic-host",
    "claude",
    "--semantic-model",
    "dry-model",
    "--semantic-effort",
    "medium",
  ]);
});
