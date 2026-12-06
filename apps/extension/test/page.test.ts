import { beforeAll, describe, expect, test } from "bun:test";
import { observeSnapshot } from "../../../packages/engine/src/screen/observation";
import { setupDom } from "../../../packages/ui/testing/dom";
import { pageChecked, pagePointOf, pageSelect, pageSnapshot } from "../src/driver/page";

// The page scripts run in the tab as their own source text: here they run against the shared test DOM.
setupDom();

beforeAll(() => {
  document.body.innerHTML = `
    <nav aria-label="Main"><a href="/home">Home</a><a href="/explore">Explore</a></nav>
    <main>
      <h1>Post</h1>
      <div role="dialog" aria-label="Compose">
        <div contenteditable="true" aria-label="Post text">hello</div>
        <label>Who can reply <select id="who"><option value="all">Everyone</option><option value="follow">Accounts you follow</option></select></label>
        <label><input type="checkbox" id="c"> Add a poll</label>
        <input type="password" aria-label="Password" value="secret">
        <button>Post</button>
        <button style="display:none">Hidden</button>
        <div aria-hidden="true"><button>Ghost</button></div>
      </div>
      <p>Your post goes out "as you".</p>
    </main>`;
});

describe("pageSnapshot", () => {
  test("writes the lines the screen layer reads, with refs for what can be acted on", () => {
    const shot = pageSnapshot(4000);
    const screen = observeSnapshot({ text: shot.snapshot, url: shot.url, refs: shot.refs });
    const names = screen.elements.map((e) => `${e.role} ${e.name}`);
    expect(names).toContain("link Home");
    expect(names).toContain("heading Post");
    expect(names).toContain("textbox Post text");
    expect(names).toContain("button Post");
    expect(names).toContain("checkbox Add a poll");
    expect(names.some((n) => n.startsWith("combobox Who can reply"))).toBe(true);
    // Hidden things are not on the screen, a password's value never is.
    expect(shot.snapshot).not.toContain("Hidden");
    expect(shot.snapshot).not.toContain("Ghost");
    expect(shot.snapshot).not.toContain("secret");
    expect(shot.snapshot).toContain('- text: Your post goes out "as you".');
    // An element's place: the dialog it sits in.
    const post = screen.elements.find((e) => e.role === "button" && e.name === "Post");
    expect(post?.context[0]).toBe('dialog "Compose"');
    expect(shot.url).toBe(location.href);
  });

  test("stops at its line limit and says the page goes on", () => {
    const shot = pageSnapshot(3);
    expect(shot.snapshot.split("\n")).toHaveLength(4);
    expect(shot.snapshot).toContain("the page goes on");
  });
});

describe("refs", () => {
  test("a ref of the last look finds its element, and a stale one says to look again", () => {
    const shot = pageSnapshot(4000);
    const box = Object.entries(shot.refs).find(([, v]) => v.role === "checkbox")?.[0] as string;
    expect(pageChecked(box)).toEqual({ checked: false });
    expect(pagePointOf("e999")).toEqual({ error: "e999 is no longer on the page: take a new look" });
  });

  test("a list is picked by its words or value", () => {
    const shot = pageSnapshot(4000);
    const list = Object.entries(shot.refs).find(([, v]) => v.role === "combobox")?.[0] as string;
    expect(pageSelect(list, "Accounts you follow")).toEqual({ ok: true });
    expect((document.getElementById("who") as HTMLSelectElement).value).toBe("follow");
    expect(pageSelect(list, "Nobody")).toEqual({ error: `${list} has no option "Nobody"` });
  });
});
