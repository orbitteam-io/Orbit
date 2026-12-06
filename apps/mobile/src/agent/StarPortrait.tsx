import { paintStar, STAR_BOX, type StarRecipe, starCropFor } from "@cyryx-orbit/ui/person/star";
import { Canvas, createPicture, Picture } from "@shopify/react-native-skia";
import { useMemo } from "react";
import { asCtx, compile, RecordingContext } from "./recorder";
import { replay } from "./skia-ctx";

/**
 * A person's star (ADR 0166), drawn by the same engine as the web's (`@cyryx-orbit/ui/person/star`) on a Skia canvas,
 * so a portrait looks the same on the phone as on the web: closer up to 48 points, its whole sky above.
 */
export function StarPortrait({ recipe, size }: { recipe: StarRecipe; size: number }) {
  const code = Object.values(recipe).join(".");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `code` is the recipe by value
  const picture = useMemo(() => {
    const rec = new RecordingContext();
    // As the web's `renderStar`: the whole star fills the box, the face comes closer, centred on the star.
    if (starCropFor(size) === "face") {
      const side = size * 1.3;
      paintStar(asCtx(rec), recipe, size / 2 - STAR_BOX.cx * side, size / 2 - STAR_BOX.cy * side + size * 0.02, side);
    } else paintStar(asCtx(rec), recipe, 0, 0, size);
    const ops = compile(rec.commands);
    return createPicture((canvas) => replay(canvas, ops), { width: size, height: size });
  }, [code, size]);
  return (
    <Canvas style={{ width: size, height: size }}>
      <Picture picture={picture} />
    </Canvas>
  );
}
