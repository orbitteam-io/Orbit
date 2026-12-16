import { expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";
import { copyScreenContent, measureScreen } from "@/components/live/canvas/screen-layout";

setupDom();

function copy(source: string) {
  const target = document.implementation.createHTMLDocument("");
  copyScreenContent(source, target);
  return target;
}

test("retains nested editable layout but no active markup, redirects, remote resources or nested contexts", () => {
  const doc =
    copy(`<html><head><meta http-equiv="refresh" content="0"><style>@import "about:blank";.card{background:#abc;cursor:url(about:blank), auto}</style></head><body>
 <main class="card" onclick="bad()"><a href="about:blank"><strong>Read</strong></a><div hidden>Hidden</div>
 <iframe srcdoc="<script>bad()</script>"></iframe><script>bad()</script><svg><script>bad()</script></svg>
 <button formaction="/elsewhere">Go</button></main></body></html>`);
  expect(doc.querySelector("main.card strong")?.textContent).toBe("Read");
  expect(doc.querySelector("style")?.textContent).toContain(".card");
  expect(doc.querySelector("style")?.textContent).not.toContain("about:blank");
  expect(doc.querySelector("main [hidden]")).toBeTruthy();
  expect(doc.querySelector("iframe,script,svg,meta,[href],[onclick],[formaction]")).toBeNull();
});

test("allows only signature-matched raster data and falls back to plain alt text", () => {
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const doc = copy(
    `<body><img src="${png}" width="20" height="10" alt="Pixel"><img src="data:image/png;base64,PHN2Zz4=" alt="Fallback"><img alt="Missing"></body>`,
  );
  expect(doc.querySelectorAll("img")).toHaveLength(1);
  expect(doc.querySelector("img")?.getAttribute("src")).toBe(png);
  expect(doc.body.textContent).toContain("Fallback");
  expect(doc.body.textContent).toContain("Missing");
});

test("refuses unbounded or empty inputs", async () => {
  expect(() => copy(" ")).toThrow("markup");
  expect(() => copy("a".repeat(200001))).toThrow("markup");
  expect(() => copy(`<body>${"<div>".repeat(66)}x${"</div>".repeat(66)}</body>`)).toThrow("nesting");
  await expect(measureScreen("x", Number.NaN, 40)).rejects.toThrow("dimensions");
  expect(document.querySelector("iframe")).toBeNull();
});
