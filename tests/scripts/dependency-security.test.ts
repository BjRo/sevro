import { test } from "bun:test";
import { dependencySecurityProbe } from "../fixtures/dependency-security";

test("GHSA-253c-mchw-3w2r: linkify handles soft-broken email lines", () => {
  dependencySecurityProbe(`
    import assert from "node:assert/strict";
    import MarkdownIt from "markdown-it";
    const parser = new MarkdownIt({ linkify: true });
    const count = 40_000;
    const html = parser.render("a@b.co\\n".repeat(count));
    assert.equal(html.match(/href="mailto:a@b.co"/g)?.length, count);
    assert.equal(parser.render("Visit https://example.com"),
      '<p>Visit <a href="https://example.com">https://example.com</a></p>\\n');
  `);
}, 15_000);

test("GHSA-253c-mchw-3w2r: linkify handles repeated unknown schemes", () => {
  dependencySecurityProbe(`
    import assert from "node:assert/strict";
    import MarkdownIt from "markdown-it";
    const parser = new MarkdownIt({ linkify: true });
    const input = "a://".repeat(100_000);
    assert.equal(parser.render(input), "<p>" + input + "</p>\\n");
    assert.equal(parser.render("Contact a@b.co"),
      '<p>Contact <a href="mailto:a@b.co">a@b.co</a></p>\\n');
  `);
}, 15_000);

test("GHSA-r4xh-jqrq-34v2: TOML parses flat dot-free keys", () => {
  dependencySecurityProbe(`
    import assert from "node:assert/strict";
    import { parse } from "smol-toml";
    const count = 512_000;
    const input = Array.from({ length: count }, (_, index) => "k" + index + " = 1\\n").join("");
    const parsed = parse(input);
    assert.equal(Object.keys(parsed).length, count);
    assert.equal(parsed.k0, 1);
    assert.equal(parsed["k" + (count - 1)], 1);
    const configured = parse('agents.max_concurrent_threads_per_session = 7\\n"quoted.key" = 9\\n',
      { integersAsBigInt: true });
    assert.equal(configured.agents.max_concurrent_threads_per_session, 7n);
    assert.equal(configured["quoted.key"], 9n);
  `);
}, 15_000);

test("GHSA-r4xh-jqrq-34v2: TOML parses repeated dot-free table headers", () => {
  dependencySecurityProbe(`
    import assert from "node:assert/strict";
    import { parse } from "smol-toml";
    const count = 1_000_000;
    const parsed = parse('[["entry"]]\\n'.repeat(count));
    assert.equal(parsed.entry.length, count);
    assert.equal(Object.keys(parsed.entry[0]).length, 0);
    assert.equal(Object.keys(parsed.entry[count - 1]).length, 0);
  `);
}, 15_000);

test.each([
  { label: "double", opening: '"', closing: "'" },
  { label: "single", opening: "'", closing: '"' },
])(
  "GHSA-r7fv-28h4-cvq7: smartquotes handles unmatched $label quotes",
  ({ opening, closing }) => {
    dependencySecurityProbe(`
    import assert from "node:assert/strict";
    import MarkdownIt from "markdown-it";
    const parser = new MarkdownIt({ typographer: true });
    const count = 300_000;
    const input = (${JSON.stringify(opening)} + "a ").repeat(count)
      + ("b" + ${JSON.stringify(closing)} + " ").repeat(count);
    assert.equal(parser.render(input),
      "<p>" + input.trimEnd().replaceAll('"', "&quot;") + "</p>\\n");
    assert.equal(parser.render('"Hello," she said. \\'Hi!\\''),
      "<p>“Hello,” she said. ‘Hi!’</p>\\n");
  `);
  },
  15_000,
);

test("GHSA-gfr2-rv44-r23c: reference labels count Unicode code points", () => {
  dependencySecurityProbe(`
    import assert from "node:assert/strict";
    import MarkdownIt from "markdown-it";
    const parser = new MarkdownIt();
    const accepted = "😀".repeat(999);
    assert.equal(parser.render("[valid][" + accepted + "]\\n\\n[" + accepted + "]: /target\\n"),
      '<p><a href="/target">valid</a></p>\\n');
    const rejected = "a".repeat(1000);
    const html = parser.render("[invalid][" + rejected + "]\\n\\n[" + rejected + "]: /target\\n");
    assert.equal(html.includes('<a href="/target">'), false);
  `);
}, 15_000);
