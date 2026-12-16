import { expect, test } from "bun:test";
import * as Y from "yjs";
import {
  addShape,
  initCanvas,
  placeScreenCopy,
  readShapeById,
  readShapes,
  shapesMapOf,
  updateShape,
  validateCanvas,
} from "../src/canvas";
import { LOCAL, SYSTEM } from "../src/origins";

function setup() {
  const doc = new Y.Doc();
  initCanvas(doc, SYSTEM);
  const id = addShape(doc, { type: "html", screenSource: "<main>Hello</main>", x: 10, y: 20, w: 390, h: 844 }, LOCAL);
  const screen = readShapeById(doc, id);
  if (!screen) throw Error("Missing fixture");
  return { doc, id, screen };
}
const text = { type: "text" as const, x: 14, y: 30, w: 130, h: 24, text: "Hello" };

test("editable screen copy is one undo step and preserves the source on both peers", () => {
  const { doc, id, screen } = setup();
  const undo = new Y.UndoManager(shapesMapOf(doc), { trackedOrigins: new Set([LOCAL]) });
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  const copy = placeScreenCopy(
    doc,
    screen,
    [text, { type: "shape", kind: "rect", x: 12, y: 89, w: 200, h: 45, fill: "#223344" }],
    "Inbox",
    undefined,
  );
  const shapes = readShapes(doc);
  expect(shapes).toHaveLength(4);
  expect(readShapeById(doc, id)).toEqual(screen);
  expect(copy.box.x).toBeGreaterThanOrEqual(screen.x + screen.w);
  const layer = shapes.find((s) => s.type === "text");
  expect(layer).toMatchObject({ x: copy.box.x + 14, y: copy.box.y + 30, parent: copy.id });
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc, Y.encodeStateVector(other)));
  expect(readShapes(other)).toEqual(shapes);
  expect(validateCanvas(other)).toEqual([]);
  undo.undo();
  expect(readShapes(doc)).toEqual([screen]);
  undo.redo();
  expect(readShapes(doc)).toEqual(shapes);
  updateShape(doc, layer?.id ?? "", { text: "Changed", x: copy.box.x + 60 }, LOCAL);
  expect(readShapeById(doc, layer?.id ?? "")?.x).toBe(copy.box.x + 60);
  expect(readShapeById(doc, id)).toEqual(screen);
});
test("failed, locked and stale conversions leave the live canvas untouched", () => {
  const { doc, id, screen } = setup();
  expect(() => placeScreenCopy(doc, screen, [text, { ...text, w: -1 }], "Bad", undefined)).toThrow();
  expect(readShapes(doc)).toEqual([screen]);
  for (const change of [{ locked: true }, { locked: false, w: 500 }, { w: 390, screenSource: "Updated" }]) {
    updateShape(doc, id, change, LOCAL);
    expect(() => placeScreenCopy(doc, screen, [text], "Stale", undefined)).toThrow();
    expect(readShapes(doc)).toHaveLength(1);
  }
});
