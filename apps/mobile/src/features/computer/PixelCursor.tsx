import { memo } from "react";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { CURSOR_CELLS } from "./pixel-cursor";

/** Fixed, whatever the app's theme: it draws over the agent's desktop, never over the app. */
const RIM = "#ffffff";
const BODY = "#3f4bd0";
const LIGHT = "#8f9bff";

/** Points per grid unit: about as large as a fingertip's aim needs. */
export const CURSOR_SIZE = { width: CURSOR_CELLS.width * 2, height: CURSOR_CELLS.height * 2 };

/** The arrow on the cursor's grid: its tip at the top left corner is where a click lands. */
const ARROW = "M1 1L1 14.6L4.35 11.55L6.7 16.7L9.05 15.65L6.75 10.6L11.2 10.6Z";

/** The person's pointer, drawn by the app over the screen: a smooth arrow, white rim, the brand's blue inside. */
export const PixelCursor = memo(function PixelCursor() {
  return (
    <Svg
      width={CURSOR_SIZE.width}
      height={CURSOR_SIZE.height}
      viewBox={`0 0 ${CURSOR_CELLS.width} ${CURSOR_CELLS.height}`}
    >
      <Defs>
        <LinearGradient id="cursor-body" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={LIGHT} />
          <Stop offset="1" stopColor={BODY} />
        </LinearGradient>
      </Defs>
      <Path d={ARROW} fill="url(#cursor-body)" stroke={RIM} strokeWidth={1.3} strokeLinejoin="round" />
    </Svg>
  );
});
