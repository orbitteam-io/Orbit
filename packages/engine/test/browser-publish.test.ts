import { describe, expect, test } from "bun:test";
import { publishesOn, publishShownProblem } from "../src/browser/publish";
import type { ScreenStep } from "../src/screen/plan";

const x = "https://x.com/home";

describe("publishing through the browser asks first (ADR 0272 §5)", () => {
  test("a click that posts on a service's site is held; elsewhere it isn't", () => {
    const post: ScreenStep[] = [
      { do: "fill", target: "the post box", text: "Hello" },
      { do: "click", target: "the Post button" },
    ];
    expect(publishesOn(post, { url: x })).toBe("x");
    expect(publishesOn(post, { url: "https://example.com/form" })).toBeNull();
    // Opening the site in the plan counts from that step on.
    expect(publishesOn([{ do: "open", url: "https://www.instagram.com/" }, ...post], { url: null })).toBe("instagram");
    // Leaving it does too.
    expect(publishesOn([{ do: "open", url: "https://example.com/" }, ...post], { url: x })).toBeNull();
  });

  test("Portuguese words, Enter after typing, and the profile's own service when the page is unknown", () => {
    expect(publishesOn([{ do: "click", target: "Publicar" }], { url: "https://www.linkedin.com/feed/" })).toBe(
      "linkedin",
    );
    expect(
      publishesOn(
        [
          { do: "fill", target: "the message box", text: "oi" },
          { do: "press", key: "Enter" },
        ],
        { url: "https://web.whatsapp.com/" },
      ),
    ).toBe("whatsapp");
    expect(publishesOn([{ do: "click", target: "Tweet" }], { url: null, connector: "x" })).toBe("x");
  });

  test("searching, reading and moving around are not publishing", () => {
    expect(
      publishesOn(
        [
          { do: "fill", target: "the Search field", text: "orbit" },
          { do: "press", key: "Enter" },
          { do: "click", target: "the first result" },
          { do: "scroll", direction: "down" },
        ],
        { url: x },
      ),
    ).toBeNull();
  });

  test("the approval shows every word typed", () => {
    const steps: ScreenStep[] = [{ do: "fill", target: "the post box", text: "Launch day!" }];
    expect(publishShownProblem(steps, "Launch day!", [])).toBeNull();
    expect(publishShownProblem(steps, "Something else", [])).toContain("`text`");
    expect(publishShownProblem([{ do: "click", target: "Post" }], "", [])).toContain("Say what goes out");
    expect(publishShownProblem([{ do: "click", target: "Post" }], "", ["photo.png"])).toBeNull();
  });
});
