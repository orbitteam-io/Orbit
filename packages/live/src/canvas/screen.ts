import * as Y from "yjs";
import { LOCAL } from "../origins";
import { validateCanvas } from "./content";
import { addShape } from "./ops";
import { placeBoxes } from "./place";
import { ancestorsOf, readShapeById, readShapes, shapeIndex } from "./store";
import type { NewShape, ShapeView } from "./types";

/** Browser layout can take several frames. Recheck the live source and its enclosing frames after every await. */
export function screenStillCurrent(doc: Y.Doc, screen: ShapeView) {
  const now = readShapeById(doc, screen.id);
  if (
    !now ||
    now.type !== "html" ||
    !now.screenSource ||
    now.artifact ||
    now.locked ||
    now.hidden ||
    now.screenSource !== screen.screenSource ||
    now.w !== screen.w ||
    now.h !== screen.h ||
    now.parent !== screen.parent
  )
    return false;
  const shapes = shapeIndex(readShapes(doc, { text: false }));
  return ancestorsOf(now.id, shapes).every((id) => {
    const frame = shapes.get(id);
    return frame && !frame.locked && !frame.hidden;
  });
}

/** Build off-document so a malformed layer cannot leave a partial frame in everyone's canvas. */
export function placeScreenCopy(
  doc: Y.Doc,
  screen: ShapeView,
  pieces: readonly NewShape[],
  name: string,
  by: ShapeView["by"],
) {
  if (!screenStillCurrent(doc, screen) || !pieces.length || pieces.length > 1000)
    throw new Error("Invalid or stale screen");
  const staged = new Y.Doc();
  try {
    Y.applyUpdate(staged, Y.encodeStateAsUpdate(doc));
    const { w, h } = screen;
    const current = readShapeById(staged, screen.id);
    if (!current) throw new Error("Missing screen");
    const at = placeBoxes(staged, { count: 1, w, h, near: { x: current.x + w * 1.5 + 48, y: current.y + h / 2 } })
      .boxes[0];
    if (!at) throw new Error("No room for screen");
    const id = addShape(staged, { type: "frame", ...at, name, fill: "#ffffff", by }, LOCAL);
    for (const piece of pieces) {
      if (
        !["shape", "text", "image"].includes(piece.type) ||
        !Number.isFinite(piece.x) ||
        !Number.isFinite(piece.y) ||
        !Number.isFinite(piece.w) ||
        !Number.isFinite(piece.h) ||
        (piece.type === "image" && (!piece.asset || piece.asset.startsWith("data:")))
      )
        throw new Error("Unsupported screen layer");
      addShape(staged, { ...piece, x: at.x + (piece.x ?? 0), y: at.y + (piece.y ?? 0), parent: id, by }, LOCAL);
    }
    if (validateCanvas(staged).length) throw new Error("Invalid screen copy");
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(staged, Y.encodeStateVector(doc)), LOCAL);
    return { id, box: at };
  } finally {
    staged.destroy();
  }
}
