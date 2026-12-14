import { expect, test } from "bun:test";
import { reportDocument, reportMarkup, validateWidgetSpec } from "../src/widgets/spec";

test("HTML keeps character references as text, without attributes or navigable elements", () => {
  expect(
    reportMarkup({
      format: "html",
      body: '<p onclick="doIt()">Sales &amp; growth &#37; &lt;img&gt; & A</p><img src="//example.invalid"><a href="/private">text</a>',
    }),
  ).toBe("<p>Sales &amp; growth &#37; &lt;img&gt; &amp; A</p>text");
  expect(reportMarkup({ format: "markdown", body: "# Monthly\n**Paid** <img>" })).toBe(
    "<h1>Monthly</h1>\n<p><strong>Paid</strong> &lt;img&gt;</p>",
  );
});
test("report snapshots keep choices private and reject invalid pages", () => {
  const spec = {
    kind: "text" as const,
    items: ["Summary"],
    page: { format: "html" as const, body: "<ol><li>One", choices: ["Private action"] },
  };
  expect(validateWidgetSpec(spec).ok).toBe(true);
  for (const patch of [{ format: "js" }, { body: " " }, { body: "x".repeat(32001) }, { choices: Array(7).fill("x") }]) {
    expect(validateWidgetSpec({ ...spec, page: { ...spec.page, ...patch } }).ok).toBe(false);
  }
  const html = reportDocument("A & B", "", [{ title: "<img>", status: "ok", refreshedAt: null, spec }]);
  expect(html).toContain("<ol><li>One</li></ol>");
  expect(html).not.toContain("Private action");
  expect(html).toContain("&lt;img&gt;");
});
