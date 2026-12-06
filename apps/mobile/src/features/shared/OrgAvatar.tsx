import { accentPalette } from "@cyryx-orbit/tokens/accent";
import { logoPlate, orgInitial } from "@cyryx-orbit/ui/org-logo";
import { workspaceSky } from "@cyryx-orbit/ui/sky/accent";
import { Image } from "expo-image";
import { useMemo } from "react";
import { View } from "react-native";
import { appHeaders, useSessionCookie } from "@/lib/auth";
import { photoSource } from "@/lib/photo";
import { placeKey } from "@/lib/server";
import { serverOf } from "@/lib/server-choice";
import { LogoMark, Text, useTheme } from "@/ui";

/**
 * A workspace's face, as the web's `OrgMark`: its whole logo (a wordmark arrives uncropped) in the agent's shape
 * (rounded, the bottom-left corner cut closer), on a plate where the surface would hide its ink (`logoPlate`), else the
 * first letter of its `name` on the agent color (never Orbit's own mark), else the agent mark (no name). The logo is cached in memory and on disk (its address changes with its content) and drawn with no fade,
 * as the bars and lists show it again and again.
 */
export function OrgAvatar({
  logo,
  name,
  accent,
  size = 30,
  server,
}: {
  logo?: string | null | undefined;
  /** The workspace's name: its first letter stands in for a missing logo. */
  name?: string | null | undefined;
  /** That workspace's own accent (null: none), for a list that shows several; absent, the active workspace's. */
  accent?: string | null | undefined;
  size?: number;
  /** The place the logo is read from (another server or account signed in to, in Workspaces); the current one by default. */
  server?: string;
}) {
  const { scheme, colors } = useTheme();
  // Stable per logo, so the image isn't fetched again on every render.
  const on = server ?? placeKey();
  const cookie = useSessionCookie(on);
  // Ours waits for that place's cookie (a launch can draw from the saved copy before it is read).
  const source = useMemo(() => {
    const found = photoSource(logo, serverOf(on), appHeaders(cookie ?? ""));
    return found?.headers && cookie === undefined ? null : found;
  }, [logo, on, cookie]);
  const round = size * 0.3;
  const corners = {
    borderTopLeftRadius: round,
    borderTopRightRadius: round,
    borderBottomRightRadius: round,
    borderBottomLeftRadius: size * 0.09,
  };
  const initial = orgInitial(name);
  if (!source && initial) {
    const tones = accent !== undefined ? accentPalette(accent ?? "")[scheme] : colors;
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          corners,
          { width: size, height: size, alignItems: "center", justifyContent: "center", backgroundColor: tones.agent },
        ]}
      >
        <Text
          style={{ color: tones.onAgent, fontSize: Math.round(size * 0.5), fontWeight: "600" }}
          maxFontSizeMultiplier={1}
        >
          {initial}
        </Text>
      </View>
    );
  }
  if (!source) return <LogoMark size={size} {...(accent !== undefined ? { sky: workspaceSky(accent) } : {})} />;
  return (
    <Image
      source={source}
      cachePolicy="memory-disk"
      recyclingKey={source.uri}
      transition={0}
      contentFit="contain"
      style={{
        width: size,
        height: size,
        backgroundColor: logoPlate(logo, scheme === "dark") ?? "transparent",
        ...corners,
      }}
      accessibilityIgnoresInvertColors
    />
  );
}
