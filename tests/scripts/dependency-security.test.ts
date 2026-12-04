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
