import { bodyTones } from "@cyryx-orbit/ui/agent/engine";
import { useId } from "react";
import { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

/**
 * A color's smooth wash over a `cells`×`cells` box, inside an `Svg`: its tones from light at the top left to deep at
 * the bottom right, as the web's marks and tiles fill (the agents' body colors). The box's own shape clips it.
 */
export function ToneWash({ color, cells }: { color: string; cells: number }) {
  const id = `wash-${useId().replace(/[^\w-]/g, "")}`;
  const tones = bodyTones(color);
  const stops = [tones[0], tones[1], tones[2], tones[3], tones[4]].filter((t): t is string => Boolean(t));
  return (
    <>
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          {stops.map((c, i) => {
            const offset = stops.length > 1 ? i / (stops.length - 1) : 0;
            return <Stop key={offset} offset={offset} stopColor={c} />;
          })}
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={cells} height={cells} fill={`url(#${id})`} />
    </>
  );
}
