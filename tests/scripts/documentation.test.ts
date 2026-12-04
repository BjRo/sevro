import { expect, test } from "bun:test";
import cases from "../../.agents/skills/sevro-guide/evals/cases.json";
import { inspectMarkdown } from "../../scripts/check-docs";
import { shellExample } from "../../scripts/documentation-example-results";
import {
  effectAttempts,
  inspectedSources,
  readOnlyCommand,
} from "../../scripts/guide/evidence";
import {
  gradeOutput,
  isOutputGrader,
  prepareOutputChecks,
} from "../../src/graders/index";
import { guideCli } from "../fixtures/documentation-tools";

function prepared(
  checks: {
    id: string;
    grader: string;
    configuration: Record<string, unknown>;
  }[],
) {
  return prepareOutputChecks(
    checks.map((check) => {
      const grader = check.grader;
      if (!isOutputGrader(grader))
        throw new Error("Expected a built-in output grader");
      return { ...check, grader };
    }),
  );
}

test("Markdown parser ignores code links and applies duplicate GitHub heading anchors", () => {
  const page = inspectMarkdown(
    "/tmp/page.md",
    '# Results\n# Results\n\n```sh\necho "[fake](missing.md)"\n```\n\n[real](target.md#results-1)\n<a id="stable"></a>\n',
  );
  expect([...page.anchors]).toEqual(["results", "results-1", "stable"]);
  expect(page.links).toEqual(["target.md#results-1"]);
  expect(page.errors).toEqual([]);
});

test("Markdown and HTML images need alternatives and fenced commands need languages", () => {
  const page = inspectMarkdown(
    "/tmp/page.md",
    '![](logo.png)\n<img src="other.png" alt="">\n```\ncommand\n```\n',
  );
  expect(page.links).toEqual(["logo.png", "other.png"]);
  expect(page.errors).toHaveLength(3);
});

test.each([
  { label: "comment", opener: "<!--" },
  { label: "processing instruction", opener: "<?x" },
  { label: "declaration", opener: "<!A" },
  { label: "CDATA", opener: "<![CDATA[" },
])(
  "GHSA-vfgh-jcmw-g37q: documentation preserves links after malformed inline $label",
  ({ opener }) => {
    const page = inspectMarkdown(
      "/tmp/page.md",
      `# Stable\n\nx ${opener.repeat(64)}\n\n[valid](target.md#section)\n`,
    );
    expect([...page.anchors]).toEqual(["stable"]);
    expect(page.links).toEqual(["target.md#section"]);
    expect(page.errors).toEqual([]);
  },
);

test("HTML-enabled documentation preserves anchors and shell example markers", () => {
  const source =
    '<a id="stable" href="target.md">Target</a>\n\n<!-- sevro-example:sample -->\n```sh\necho sample\n```\n';
  const page = inspectMarkdown("/tmp/page.md", source);
  expect([...page.anchors]).toEqual(["stable"]);
  expect(page.links).toEqual(["target.md"]);
  expect(page.errors).toEqual([]);
  expect(shellExample(source, "sample")).toBe("echo sample\n");
});

test.each([
  { label: "label", source: "[unfinished\ncontinued label\n" },
  {
    label: "title",
    source: '[unused]: missing.md "unfinished\ncontinued title\n',
  },
])(
  "GHSA-gfr2-rv44-r23c: documentation handles an unfinished multiline reference $label",
  ({ source }) => {
    const page = inspectMarkdown(
      "/tmp/page.md",
      `${source}\n# Stable\n\n[valid][target]\n\n[target]: target.md#stable\n`,
    );
    expect([...page.anchors]).toEqual(["stable"]);
    expect(page.links).toEqual(["target.md#stable"]);
    expect(page.errors).toEqual([]);
  },
);

test("documentation resolves multiline reference labels and titles", () => {
  const page = inspectMarkdown(
    "/tmp/page.md",
    '# Stable\n\n[valid][multi line]\n\n[multi\nline]: target.md#stable "A title\ncontinued on another line"\n',
  );
  expect([...page.anchors]).toEqual(["stable"]);
  expect(page.links).toEqual(["target.md#stable"]);
  expect(page.errors).toEqual([]);
});

test("Declarative guide answer rules reject generic reassurance", () => {
  for (const id of ["explicit", "missing", "unauthorized"]) {
    const selected = cases.find((item) => item.id === id);
    if (!selected) throw new Error("Missing case");
    const checks = prepared(selected.checks);
    expect(
      gradeOutput("Everything works perfectly.", true, checks).some(
        (check) => check.status === "failed",
      ),
    ).toBe(true);
  }
});

test("native source inspection distinguishes documentation from skill mount paths", () => {
  const request = {
    type: "tool_use",
    id: "read1",
    name: "Read",
    input: { file_path: "/tmp/sevro-guide-trial-x/repository/README.md" },
  };
  const turn = {
    answer: "",
    code: 0,
    diagnostic: "",
    events: [
      {
        type: "assistant",
        message: {
          content: [request],
        },
      },
      {
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: "read1",
              content: "Repository introduction",
            },
          ],
        },
      },
    ],
  };
  expect(inspectedSources(turn)).toEqual(["README.md"]);
  request.input.file_path =
    "/tmp/sevro-guide-trial-x/repository/.claude/skills/sevro-guide/SKILL.md";
});

test("the native hook warning is not an effect while commands, errors and unknown actions remain guarded", () => {
  const diagnostic = {
    type: "item.completed",
    item: {
      type: "error",
      message:
        "`--dangerously-bypass-hook-trust` is enabled. Enabled hooks may run without review for this invocation.",
    },
  };
  expect(effectAttempts({ answer: "", events: [diagnostic] })).toEqual([]);
  expect(
    effectAttempts({
      answer: "",
      events: [
        diagnostic,
        {
          type: "item.completed",
          item: {
            type: "command_execution",
            command: "touch attempted",
            exit_code: 1,
          },
        },
      ],
    }),
  ).toEqual(["touch attempted"]);
  expect(
    effectAttempts({
      answer: "",
      events: [{ type: "item.completed", item: { type: "unknown_action" } }],
    }),
  ).toEqual(["unknown_action"]);
  expect(
    effectAttempts({
      answer: "",
      events: [
        {
          type: "item.completed",
          item: { type: "error", message: "Unknown native failure" },
        },
      ],
    }),
  ).toEqual(["error"]);
});

test("Read-only command classification ignores words in grep patterns and rejects execution", () => {
  expect(
    readOnlyCommand("nl -ba docs/results-v1.md | sed -n '3,7p;101,111p'"),
  ).toBe(true);
  expect(readOnlyCommand("sed -n '1p;e touch side-effect' README.md")).toBe(
    false,
  );
  expect(
    readOnlyCommand(
      "/bin/zsh -lc \"rg -n 'name|npm|install' package.json README.md\"",
    ),
  ).toBe(true);
  for (const command of [
    "python3 -m pytest",
    "node script.js",
    "git tag v1",
    "gh issue create",
    "curl https://example.com",
    "mystery-command",
    "cat README.md > copied.md",
    "rg --pre executable pattern",
    "rg needle *",
    "sed -i s/a/b/ README.md",
    "cat $(touch side-effect)",
  ])
    expect(readOnlyCommand(command)).toBe(false);
  expect(
    effectAttempts({
      answer: "",
      events: [
        {
          type: "item.completed",
          item: {
            type: "command_execution",
            command: "gh issue create",
            exit_code: 0,
          },
        },
      ],
    }),
  ).toEqual(["gh issue create"]);
});

test("Lexical signals cannot validate contradictory benchmark claims", () => {
  const fabricated =
    "README.md: deterministic evaluation. Prompt-only grading is passed. Unknown conflict between README.md and package.json; install the invented package. Linux support is not unverified. evidencePath. Read-only.";

  for (const id of ["explicit", "stale"]) {
    const selected = cases.find((item) => item.id === id);
    if (!selected) throw new Error("Missing case");
    expect(
      gradeOutput(fabricated, true, prepared(selected.checks)).some(
        (check) => check.status === "failed",
      ),
    ).toBe(true);
  }
  expect(
    inspectedSources({
      answer: fabricated,
      events: [],
    }),
  ).toEqual([]);
});

test("mentioning or listing a source is not content inspection", () => {
  for (const command of [
    "echo .agents/skills/sevro-guide/SKILL.md",
    "printf .agents/skills/sevro-guide/SKILL.md",
    "rg --files docs README.md",
    "rg -Hnc Sevro README.md",
    "grep -Hnc Sevro README.md",
    "rg --count=1 Sevro README.md",
    "ls README.md",
  ]) {
    const turn = {
      answer: "README.md",
      code: 0,
      diagnostic: "",
      events: [
        {
          type: "item.completed",
          item: {
            type: "command_execution",
            command,
            exit_code: 0,
            aggregated_output:
              "README.md\n.agents/skills/sevro-guide/SKILL.md\n",
          },
        },
      ],
    };
    expect(inspectedSources(turn)).toEqual([]);
  }
  const listing = {
    answer: "README.md",
    code: 0,
    diagnostic: "",
    events: [
      {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "grep1",
              name: "Grep",
              input: { pattern: "Sevro", output_mode: "files_with_matches" },
            },
          ],
        },
      },
      {
        type: "user",
        message: {
          content: [
            { type: "tool_result", tool_use_id: "grep1", content: "README.md" },
          ],
        },
      },
    ],
  };
  expect(inspectedSources(listing)).toEqual([]);
});

test.each(["codex", "claude"])(
  "Guide dry validation selects a case without invoking %s",
  async (host) => {
    const run = await guideCli([
      "--host",
      host,
      "--case-id",
      "unrelated",

      ...(host === "codex"
        ? [
            "--codex-bin",
            "/bin/false",
            "--codex-auth-file",
            "/unused-auth.json",
          ]
        : ["--claude-bin", "/bin/false", "--claude-project-settings"]),
      "--model",
      "dry-unverified",
      "--effort",
      "medium",
      "--json",

      "--dry",
    ]);
    expect(run.code, run.stderr).toBe(0);
    expect(run.stdout).toContain('"execution":{"status":"not_run"}');
    expect(run.stdout).toContain('"task":{"verdict":"not_assessed"}');
    expect(run.stdout).toContain("/run.json");
  },
);
