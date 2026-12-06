import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { cleanup, fireEvent, render, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { HOVER_CLOSE_MS, HOVER_SWITCH_MS, Popover, useHoverCard } from "../src";
import { box, mouse, place, step, tick } from "../testing";

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  cleanup();
  // happy-dom's window (shared by every DOM file) runs its 0 ms timeouts as one batch on a timer of its own: dropped
  // while fake, that batch never runs and no later file's window timeout fires again (Radix's outside-press
  // listener, a smooth scroll).
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

const OPEN_MS = 400;
const body = () => within(document.body);
const trigger = (name: string) => body().getByRole("button", { name });
const card = (name: string) => body().queryByRole("dialog", { name: `Cartão de ${name}` });
const open = () =>
  body()
    .queryAllByRole("dialog")
    .map((d) => d.getAttribute("aria-label"));

const { enter, leave, move } = mouse;

function Hover({ name, children }: { name: string; children?: ReactNode }) {
  const hover = useHoverCard(OPEN_MS);
  return (
    <Popover hover={hover} label={`Cartão de ${name}`} side="bottom" trigger={<button type="button">{name}</button>}>
      {hover.open && (children ?? <p>Sobre {name}</p>)}
    </Popover>
  );
}

/*
 * Alya's name at 100,100 (60×20), her card 6 px under it (280×200, from 100,126 to 380,326). Tycho's name further
 * right on the same line; Maia's mention chip right of Alya's name, over the way from Alya's name to the far side of
 * her card.
 */
const ALYA = box(100, 100, 60, 20);
const ALYA_CARD = box(100, 126, 280, 200);
const TYCHO = box(300, 100, 60, 20);
const MAIA = box(200, 112, 40, 12);

function Line() {
  return (
    <div data-testid="list">
      <Hover name="Alya" />
      <Hover name="Tycho" />
      <Hover name="Maia" />
    </div>
  );
}

/** Renders the line and opens Alya's card with the pointer resting on her name. */
async function openAlya() {
  render(<Line />);
  place(trigger("Alya"), ALYA);
  place(trigger("Tycho"), TYCHO);
  place(trigger("Maia"), MAIA);
  await enter(trigger("Alya"), 130, 110);
  await tick(OPEN_MS);
  place(card("Alya"), ALYA_CARD);
  expect(open()).toEqual(["Cartão de Alya"]);
}

describe("a card that opens on hover", () => {
  test("opens after the delay; a touch never opens it", async () => {
    render(<Line />);
    await step(() => fireEvent.pointerEnter(trigger("Alya"), { pointerType: "touch" }));
    await tick(OPEN_MS * 2);
    expect(open()).toEqual([]);
    await step(() => fireEvent.pointerLeave(trigger("Alya"), { pointerType: "touch" }));
    await enter(trigger("Alya"), 130, 110);
    await tick(OPEN_MS - 1);
    expect(open()).toEqual([]);
    await tick(1);
    expect(open()).toEqual(["Cartão de Alya"]);
  });

  test("on its way to the card the pointer may take longer than the close delay and cross other things", async () => {
    await openAlya();
    // Out of the name's right side, toward the far end of the card, over the text beside the name.
    await leave(trigger("Alya"), 160, 110);
    await move(document.body, 190, 114);
    await tick(HOVER_CLOSE_MS - 50);
    await move(document.body, 240, 120);
    await tick(HOVER_CLOSE_MS - 50);
    await move(document.body, 300, 124);
    await tick(HOVER_CLOSE_MS - 50);
    expect(open()).toEqual(["Cartão de Alya"]);
    await enter(card("Alya") as HTMLElement, 320, 140);
    await tick(HOVER_CLOSE_MS * 5);
    expect(open()).toEqual(["Cartão de Alya"]);
  });

  test("the gap between the name and the card never closes it", async () => {
    await openAlya();
    await leave(trigger("Alya"), 130, 120);
    await move(document.body, 130, 123);
    await tick(HOVER_CLOSE_MS * 5);
    expect(open()).toEqual(["Cartão de Alya"]);
  });

  test("a brief exit from the name or the card, and back, keeps it open", async () => {
    await openAlya();
    await leave(trigger("Alya"), 130, 100);
    await move(document.body, 130, 90);
    await tick(HOVER_CLOSE_MS - 100);
    await enter(trigger("Alya"), 130, 101);
    await tick(HOVER_CLOSE_MS * 2);
    expect(open()).toEqual(["Cartão de Alya"]);
    const alya = card("Alya") as HTMLElement;
    await enter(alya, 200, 200);
    await leave(alya, 381, 200);
    await move(document.body, 390, 200);
    await tick(HOVER_CLOSE_MS - 100);
    await enter(alya, 379, 200);
    await tick(HOVER_CLOSE_MS * 2);
    expect(open()).toEqual(["Cartão de Alya"]);
  });

  test("settling elsewhere closes it, the close delay after the pointer left, and resting on the way too", async () => {
    await openAlya();
    await leave(trigger("Alya"), 130, 100);
    await move(document.body, 130, 80);
    await tick(HOVER_CLOSE_MS - 1);
    expect(open()).toEqual(["Cartão de Alya"]);
    await tick(1);
    expect(open()).toEqual([]);
    cleanup();
    await openAlya();
    await leave(trigger("Alya"), 160, 110);
    await move(document.body, 190, 114);
    await tick(HOVER_CLOSE_MS);
    expect(open()).toEqual([]);
  });

  test("another trigger the pointer rests on switches cards after a short rest: never two, never none", async () => {
    await openAlya();
    // Along the line to Tycho, away from Alya's card.
    await leave(trigger("Alya"), 160, 102);
    await move(document.body, 230, 102);
    await tick(HOVER_CLOSE_MS - 50);
    await enter(trigger("Tycho"), 300, 104);
    await tick(HOVER_SWITCH_MS - 10);
    expect(open()).toEqual(["Cartão de Alya"]);
    await tick(10);
    expect(open()).toEqual(["Cartão de Tycho"]);
    await leave(trigger("Tycho"), 300, 104);
    await enter(trigger("Alya"), 159, 104);
    await tick(HOVER_SWITCH_MS);
    expect(open()).toEqual(["Cartão de Alya"]);
  });

  test("a press on the name of a card hover opened pins it, also right after a switch", async () => {
    await openAlya();
    await step(() => fireEvent.click(trigger("Alya")));
    expect(open()).toEqual(["Cartão de Alya"]);
    await leave(trigger("Alya"), 160, 102);
    await move(document.body, 230, 102);
    await enter(trigger("Tycho"), 300, 104);
    await tick(HOVER_SWITCH_MS);
    // Alya's card is pinned: hover opens nothing outside it.
    expect(open()).toEqual(["Cartão de Alya"]);
    await step(() => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }));
    expect(open()).toEqual([]);
    cleanup();
    await openAlya();
    await leave(trigger("Alya"), 160, 102);
    await move(document.body, 230, 102);
    await enter(trigger("Tycho"), 300, 104);
    await tick(HOVER_SWITCH_MS);
    expect(open()).toEqual(["Cartão de Tycho"]);
    await step(() => fireEvent.click(trigger("Tycho")));
    await leave(trigger("Tycho"), 330, 80);
    await move(document.body, 330, 60);
    await tick(HOVER_CLOSE_MS * 3);
    expect(open()).toEqual(["Cartão de Tycho"]);
    cleanup();
    // A press during the switch's rest: that card, alone.
    await openAlya();
    await leave(trigger("Alya"), 160, 102);
    await move(document.body, 230, 102);
    await enter(trigger("Tycho"), 300, 104);
    await tick(HOVER_SWITCH_MS / 2);
    await step(() => fireEvent.click(trigger("Tycho")));
    expect(open()).toEqual(["Cartão de Tycho"]);
  });

  test("a sweep across names after a card opened opens none of them", async () => {
    render(
      <div>
        <Hover name="A" />
        <Hover name="B" />
        <Hover name="C" />
        <Hover name="D" />
      </div>,
    );
    // A column of names going up, 60 px apart; each card opens below its name.
    for (const [name, y] of [
      ["A", 400],
      ["B", 340],
      ["C", 280],
      ["D", 220],
    ] as const)
      place(trigger(name), box(100, y, 60, 20));
    await enter(trigger("A"), 130, 410);
    await tick(OPEN_MS);
    const seen: string[] = [];
    // Up and away at about 1 px/ms, crossing each name for ~20 ms.
    for (const [name, y] of [
      ["A", 400],
      ["B", 340],
      ["C", 280],
      ["D", 220],
    ] as const) {
      if (name !== "A") {
        await enter(trigger(name), 130, y + 19);
        await tick(20);
        seen.push(
          ...open()
            .filter((n) => n !== "Cartão de A")
            .map(String),
        );
      }
      await leave(trigger(name), 130, y - 1);
      await move(document.body, 130, y - 20);
      await tick(40);
    }
    expect(seen).toEqual([]);
  });

  test("a trigger crossed on the way to a card doesn't take over; one the pointer rests on does", async () => {
    await openAlya();
    await leave(trigger("Alya"), 160, 110);
    await enter(trigger("Maia"), 205, 115);
    await move(trigger("Maia"), 215, 117);
    await tick(200);
    await move(trigger("Maia"), 230, 119);
    await tick(200);
    await leave(trigger("Maia"), 240, 120);
    await move(document.body, 280, 123);
    await enter(card("Alya") as HTMLElement, 300, 130);
    await tick(OPEN_MS * 2);
    expect(open()).toEqual(["Cartão de Alya"]);
    cleanup();
    await openAlya();
    await leave(trigger("Alya"), 160, 110);
    await enter(trigger("Maia"), 205, 115);
    await move(trigger("Maia"), 210, 116);
    // Resting on Maia: Alya's card goes, then Maia's opens.
    await tick(HOVER_CLOSE_MS);
    expect(open()).toEqual([]);
    await tick(OPEN_MS - HOVER_CLOSE_MS);
    expect(open()).toEqual(["Cartão de Maia"]);
  });

  test("a scroll that takes the trigger from under the pointer closes it; one inside the card, or elsewhere, doesn't", async () => {
    await openAlya();
    const list = body().getByTestId("list");
    // The box someone types in scrolls as they type.
    const typing = document.createElement("textarea");
    document.body.append(typing);
    await step(() => fireEvent.scroll(typing));
    expect(open()).toEqual(["Cartão de Alya"]);
    typing.remove();
    // The list scrolls a little: the name is still under the pointer.
    place(trigger("Alya"), box(100, 95, 60, 20));
    await step(() => fireEvent.scroll(list));
    expect(open()).toEqual(["Cartão de Alya"]);
    // On the card, which scrolls its own contents.
    const alya = card("Alya") as HTMLElement;
    await leave(trigger("Alya"), 130, 115, alya);
    await enter(alya, 200, 200);
    await step(() => fireEvent.scroll(within(alya).getByText("Sobre Alya")));
    expect(open()).toEqual(["Cartão de Alya"]);
    await leave(alya, 130, 125, trigger("Alya"));
    await enter(trigger("Alya"), 130, 110);
    // The list scrolls the name away (the card follows it a frame later).
    place(trigger("Alya"), box(100, 40, 60, 20));
    await step(() => fireEvent.scroll(list));
    expect(open()).toEqual([]);
  });

  test("a card inside a card opens beside it, and the outer one stays while the pointer goes to the inner one", async () => {
    render(
      <Hover name="Equipe">
        <Hover name="Alya" />
      </Hover>,
    );
    place(trigger("Equipe"), box(100, 40, 60, 20));
    await enter(trigger("Equipe"), 130, 50);
    await tick(OPEN_MS);
    const team = card("Equipe") as HTMLElement;
    place(team, box(100, 66, 200, 120));
    await leave(trigger("Equipe"), 130, 60, team);
    await enter(team, 130, 70);
    // Alya's row in the list; her card opens past the list's right edge.
    place(trigger("Alya"), box(110, 80, 180, 20));
    await enter(trigger("Alya"), 130, 90);
    await tick(OPEN_MS);
    expect(open()).toEqual(["Cartão de Equipe", "Cartão de Alya"]);
    const alya = card("Alya") as HTMLElement;
    place(alya, box(310, 70, 200, 200));
    // Out of the row's end over the list, then out of the list, toward her card's lower part.
    await leave(trigger("Alya"), 290, 95, team);
    await move(team, 295, 110);
    await tick(HOVER_CLOSE_MS - 50);
    await leave(team, 301, 120);
    await move(document.body, 305, 125);
    await tick(HOVER_CLOSE_MS - 50);
    expect(open()).toEqual(["Cartão de Equipe", "Cartão de Alya"]);
    await enter(alya, 320, 130);
    await tick(HOVER_CLOSE_MS * 3);
    expect(open()).toEqual(["Cartão de Equipe", "Cartão de Alya"]);
    // Out of both: both go.
    await leave(alya, 600, 130);
    await move(document.body, 650, 130);
    await tick(HOVER_CLOSE_MS);
    expect(open()).toEqual([]);
  });

  test("a card a press opened stays when the pointer leaves, and hover opens no other one over it, until Esc", async () => {
    render(<Line />);
    place(trigger("Alya"), ALYA);
    place(trigger("Tycho"), TYCHO);
    await enter(trigger("Alya"), 130, 110);
    await step(() => fireEvent.click(trigger("Alya")));
    expect(open()).toEqual(["Cartão de Alya"]);
    await leave(trigger("Alya"), 130, 80);
    await move(document.body, 130, 60);
    await tick(HOVER_CLOSE_MS * 3);
    expect(open()).toEqual(["Cartão de Alya"]);
    await enter(trigger("Tycho"), 330, 110);
    await tick(OPEN_MS * 2);
    expect(open()).toEqual(["Cartão de Alya"]);
    await step(() => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }));
    expect(open()).toEqual([]);
  });

  test("a card pressed open inside a card hover opened pins it too: the pointer may rest on the inner one", async () => {
    render(
      <Hover name="Equipe">
        <Hover name="Alya" />
      </Hover>,
    );
    place(trigger("Equipe"), box(100, 40, 60, 20));
    await enter(trigger("Equipe"), 130, 50);
    await tick(OPEN_MS);
    const team = card("Equipe") as HTMLElement;
    place(team, box(100, 66, 200, 120));
    await leave(trigger("Equipe"), 130, 60, team);
    await enter(team, 130, 70);
    place(trigger("Alya"), box(110, 80, 180, 20));
    await enter(trigger("Alya"), 130, 90);
    await tick(100);
    // A press on the row, before the hover delay: her card, under the row and over the list.
    await step(() => fireEvent.click(trigger("Alya")));
    const alya = card("Alya") as HTMLElement;
    place(alya, box(110, 106, 200, 200));
    await leave(trigger("Alya"), 130, 101, alya);
    await enter(alya, 130, 110);
    await move(alya, 135, 130);
    await tick(HOVER_CLOSE_MS * 3);
    expect(open()).toEqual(["Cartão de Equipe", "Cartão de Alya"]);
  });

  test("inside a card a press opened, hover still opens the cards in it", async () => {
    render(
      <Hover name="Equipe">
        <Hover name="Alya" />
      </Hover>,
    );
    await step(() => fireEvent.click(trigger("Equipe")));
    await enter(trigger("Alya"), 130, 90);
    await tick(OPEN_MS);
    expect(open()).toEqual(["Cartão de Equipe", "Cartão de Alya"]);
  });

  test("a card that opens on hover still watches its size, to move over its trigger when the window is short", async () => {
    const watched: Element[] = [];
    const Real = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      observe(el: Element) {
        watched.push(el);
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      await openAlya();
      expect(watched).toContain(card("Alya") as Element);
    } finally {
      globalThis.ResizeObserver = Real;
    }
  });
});
