import type { SkyPair } from "@cyryx-orbit/ui/agent/engine";
import { useId } from "react";
import { Image, View } from "react-native";
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Mask,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

/** The ring on the 120 grid, as the web's `LogoMark` (packages/ui): thick in front, thin behind. */
const RING = "M6 60a54 17 0 1 0 108 0a54 17 0 1 0-108 0ZM11 58.5a49 12.5 0 1 0 98 0a49 12.5 0 1 0-98 0Z";
const TILT = "rotate(-22 60 60)";

/**
 * The Orbit mark, as the web's (`packages/ui` `LogoMark`): the official mark, cut from the official logo picture,
 * the painted planet with its glowing red orbit and three Orbis (ADR 0280 addendum of 2026-12-07). A workspace without a logo of its own wears it. `sky`: a given workspace's
 * pair (`workspaceSky`): the mark drawn with its planet in those colors.
 */
export function LogoMark({ size, sky }: { size: number; sky?: SkyPair }) {
  // The official mark's picture (packages/ui/scripts/lit-mark): it spans the 120 grid widened to 160.
  if (!sky) return <LitMark size={size} />;
  return <FlatMark size={size} sky={sky} />;
}

const LIT = require("../../assets/images/logo-mark.png");
function LitMark({ size }: { size: number }) {
  const big = (size * 160) / 120;
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no">
      <Image source={LIT} style={{ position: "absolute", left: -size / 6, top: -size / 6, width: big, height: big }} />
    </View>
  );
}

function FlatMark({ size, sky }: { size: number; sky: SkyPair }) {
  const id = `logo-${useId().replace(/[^\w-]/g, "")}`;
  const ref = (name: string) => `url(#${id}-${name})`;
  const [light, deep] = sky;
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120" accessibilityElementsHidden importantForAccessibility="no">
      <Defs>
        <ClipPath id={`${id}-back`}>
          <Rect x="0" y="0" width="120" height="60" />
        </ClipPath>
        <ClipPath id={`${id}-front`}>
          <Rect x="0" y="60" width="120" height="60" />
        </ClipPath>
        <ClipPath id={`${id}-disc`}>
          <Circle cx="60" cy="60" r="29" />
        </ClipPath>
        <Mask id={`${id}-planet`} maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="120">
          <Rect width="120" height="120" fill="#fff" />
          <G transform={TILT}>
            <Path d={RING} fillRule="evenodd" fill="#000" stroke="#000" strokeWidth="5" clipPath={ref("front")} />
          </G>
        </Mask>
        <Mask id={`${id}-ring`} maskUnits="userSpaceOnUse" x="-10" y="-10" width="140" height="140">
          <Rect x="-10" y="-10" width="140" height="140" fill="#fff" />
          <Circle cx="114" cy="60" r="11.5" fill="#000" />
        </Mask>
        <RadialGradient id={`${id}-body`} cx="36%" cy="30%" r="78%">
          <Stop offset="0" stopColor={light} />
          <Stop offset="0.38" stopColor={light} />
          <Stop offset="0.74" stopColor={deep} />
          <Stop offset="1" stopColor={deep} />
        </RadialGradient>
        <RadialGradient id={`${id}-night`} cx="34%" cy="28%" r="82%">
          <Stop offset="0.5" stopColor="#0a0610" stopOpacity="0" />
          <Stop offset="0.82" stopColor="#0a0610" stopOpacity="0.35" />
          <Stop offset="1" stopColor="#0a0610" stopOpacity="0.7" />
        </RadialGradient>
        <LinearGradient id={`${id}-air`} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#e6f0ff" stopOpacity="0.9" />
          <Stop offset="0.45" stopColor="#e6f0ff" stopOpacity="0" />
        </LinearGradient>
        <LinearGradient id={`${id}-band`} x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor="#8f1512" />
          <Stop offset="0.3" stopColor="#e5322d" />
          <Stop offset="0.62" stopColor="#ff6a5c" />
          <Stop offset="0.85" stopColor="#e5322d" />
          <Stop offset="1" stopColor="#9e1a16" />
        </LinearGradient>
        <RadialGradient id={`${id}-moon`} cx="34%" cy="30%" r="75%">
          <Stop offset="0" stopColor="#ffe0d4" />
          <Stop offset="0.3" stopColor="#ff5a45" />
          <Stop offset="0.75" stopColor="#c21f19" />
          <Stop offset="1" stopColor="#6e0f0c" />
        </RadialGradient>
        <RadialGradient id={`${id}-halo`} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor="#ff4a3a" stopOpacity="0.55" />
          <Stop offset="1" stopColor="#ff4a3a" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <G transform={TILT} mask={ref("ring")}>
        <Path d={RING} fillRule="evenodd" clipPath={ref("back")} fill={ref("band")} opacity={0.85} />
      </G>
      <G mask={ref("planet")}>
        <Circle cx="60" cy="60" r="29" fill={ref("body")} />
        <G clipPath={ref("disc")}>
          <G transform={TILT} fill="#8a6f55">
            <Ellipse cx="58" cy="44" rx="34" ry="2.6" opacity={0.16} />
            <Ellipse cx="64" cy="50.5" rx="34" ry="1.6" opacity={0.12} />
            <Ellipse cx="56" cy="69" rx="34" ry="3" opacity={0.14} />
            <Ellipse cx="62" cy="76" rx="34" ry="1.8" opacity={0.12} />
          </G>
          <G transform={TILT} fill="#fffaf0">
            <Ellipse cx="54" cy="39" rx="30" ry="1.6" opacity={0.35} />
            <Ellipse cx="60" cy="57" rx="34" ry="2" opacity={0.18} />
          </G>
          <G transform={`${TILT} translate(1.2 3.4)`}>
            <Path d={RING} fillRule="evenodd" fill="#140a0c" opacity={0.32} clipPath={ref("front")} />
          </G>
          <Circle cx="60" cy="60" r="29" fill={ref("night")} />
          <Circle cx="60" cy="60" r="28.4" fill="none" stroke={ref("air")} strokeWidth={1.3} />
          <Ellipse cx="49" cy="45" rx="7" ry="4.2" fill="#ffffff" opacity={0.35} transform="rotate(-35 49 45)" />
        </G>
      </G>
      <G transform={TILT}>
        <G mask={ref("ring")}>
          <Path d={RING} fillRule="evenodd" clipPath={ref("front")} fill={ref("band")} />
        </G>
        <Circle cx="114" cy="60" r="15" fill={ref("halo")} />
        <Circle cx="114" cy="60" r="7.5" fill={ref("moon")} />
      </G>
    </Svg>
  );
}
