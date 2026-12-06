import { describe, expect, test } from "bun:test";
import {
  ACCESSORIES,
  ACCESSORY_PALETTE,
  ACCESSORY_REACH,
  AGENT_GRADIENTS,
  AGENT_WORLDS,
  accessoryAt,
  accessoryTop,
  bodyPath,
  bodyTones,
  contrastOf,
  customGradient,
  drawAccessory,
  drawAgent,
  drawSleep,
  EYE_COLOR,
  EYE_STYLES,
  eyeShapes,
  gradientOf,
  hexToHsv,
  hsvToHex,
  inBody,
  luminance,
  mentionTone,
  nearestPreset,
  pickerStart,
  SLEEP_SPOTS,
  sleepPose,
  spriteBody,
  spriteGrid,
} from "../src/agent/engine.js";
import { agentGradient, appearanceStyle, normalizeAppearance } from "../src/components/AgentLook";
import { SPRITE } from "../src/sky/engine";

describe("agent engine: one agent everywhere", () => {
  test("the eyes are white and mirror each other around the middle, in every style and pose", () => {
    expect(EYE_COLOR).toBe("#ffffff");
    for (const style of Object.keys(EYE_STYLES)) {
      for (const pose of [{}, { writing: true }, { blink: true }]) {
        const [l, r] = eyeShapes(style, pose);
        expect(l && r).toBeTruthy();
        if (!l || !r) continue;
        expect(l.x + l.w / 2 + (r.x + r.w / 2)).toBeCloseTo(1, 6);
        expect(l.y).toBe(r.y);
        expect(l.w).toBe(r.w);
      }
    }
  });

  test("writing turns any style into short dashes; blinking closes them", () => {
    const [dash] = eyeShapes("happy", { writing: true });
    expect(dash?.kind).toBe("pill");
    expect(dash && dash.w > dash.h).toBe(true);
    const [open] = eyeShapes("round");
    const [closed] = eyeShapes("round", { blink: true });
    expect((closed?.h ?? 1) < (open?.h ?? 0)).toBe(true);
  });

  test("the sky's pixel agent is the same shape: a round planet, two eyes, symmetric", () => {
    const g = spriteGrid(9);
    expect(SPRITE).toEqual(g);
    for (const [x, y] of [
      [0, 0],
      [8, 0],
      [0, 8],
      [8, 8],
    ])
      expect(g[y as number]?.[x as number]).toBe(".");
    expect(g[4]?.[0]).toBe("X");
    expect(g[4]?.[8]).toBe("X");
    const eyes = g.flatMap((row, y) => [...row].flatMap((c, x) => (c === "o" ? [[x, y]] : [])));
    expect(eyes.length).toBeGreaterThanOrEqual(2);
    for (const [x, y] of eyes) expect(g[y as number]?.[8 - (x as number)]).toBe("o");
  });

  test("colors, tones and shape agree with the components", () => {
    expect(agentGradient("rose")).toEqual(AGENT_GRADIENTS.rose);
    const light = (c: string) => [1, 3, 5].reduce((s, i) => s + Number.parseInt(c.slice(i, i + 2), 16), 0);
    const tones = bodyTones("teal");
    expect(light(tones[0] ?? "")).toBeLessThan(light(tones[4] ?? ""));
    expect(light(bodyTones("teal", true)[4] ?? "")).toBeLessThan(light(tones[4] ?? ""));
    expect(spriteBody("sky")).toBe("#04203f");
    expect(inBody(0.5, 0.5)).toBe(true);
    expect(inBody(0.01, 0.01)).toBe(false);
    expect(inBody(0.04, 0.96)).toBe(false);
    expect(inBody(0.02, 0.5)).toBe(true);
    expect(bodyPath(0, 0, 1).startsWith("M")).toBe(true);
  });

  test("a custom #rrggbb is built like the presets and kept readable", () => {
    // A preset's own bottom comes back as the bottom, with a lighter top of the same hue.
    for (const [top, bottom] of Object.values(AGENT_GRADIENTS)) {
      const [ctop, cbottom] = customGradient(bottom);
      expect(cbottom).toBe(bottom);
      expect(luminance(ctop)).toBeGreaterThan(luminance(bottom));
      expect(Math.abs(hexToHsv(ctop)[0] - hexToHsv(top)[0]) % 360).toBeLessThan(12);
    }
    // Extremes are clamped: white eyes still read (about 3:1) and the body never vanishes into black.
    for (const hex of ["#ffffff", "#ffff00", "#00ff00", "#000000", "#00ffff", "#7f7f7f"]) {
      const [top, bottom] = customGradient(hex);
      expect(luminance(bottom)).toBeLessThanOrEqual(0.28);
      expect(luminance(bottom)).toBeGreaterThan(0.05);
      expect(luminance(top)).toBeGreaterThan(luminance(bottom));
    }
    expect(gradientOf("#0063D1")).toEqual(customGradient("#0063d1"));
    expect(gradientOf("rose")).toEqual(AGENT_GRADIENTS.rose);
    expect(gradientOf("#12345")).toEqual(AGENT_GRADIENTS.sky);
    expect(bodyTones("#1f8a4c").slice(0, 2)).toEqual(bodyTones("green").slice(0, 2));
  });

  test("a custom top never washes out more than amber's (the light tones behind the eyes)", () => {
    const behindEyes = (color: string) => 1.05 / (luminance(bodyTones(color)[2] ?? "") + 0.05);
    const amber = behindEyes("amber");
    for (const hex of ["#ffff00", "#00ffff", "#00ff00", "#ffffff", "#ccff00", "#ffd000"]) {
      expect(behindEyes(hex)).toBeGreaterThanOrEqual(amber - 0.01);
      expect(luminance(gradientOf(hex)[0])).toBeLessThanOrEqual(0.59);
    }
  });

  test("a custom color maps to the closest preset by hue, graphite when nearly gray", () => {
    for (const name of Object.keys(AGENT_GRADIENTS)) expect(nearestPreset(name)).toBe(name as never);
    expect(nearestPreset("#e0457b")).toBe("rose");
    expect(nearestPreset("#ffd000")).toBe("amber");
    expect(nearestPreset("#20c060")).toBe("green");
    expect(nearestPreset("#808080")).toBe("graphite");
    expect(nearestPreset("nonsense")).toBe("sky");
  });

  test("the picker starts from the current color: a preset's own tone, a custom one as is", () => {
    expect(pickerStart("amber")).toBe(AGENT_GRADIENTS.amber[1]);
    expect(pickerStart("#ABCDEF")).toBe("#abcdef");
    expect(pickerStart(undefined)).toBe(AGENT_GRADIENTS.sky[1]);
  });

  test("hex and hsv round-trip (the picker's area and hue slider)", () => {
    for (const hex of ["#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff", "#1a2b3c", "#c07d0b", "#808080"]) {
      const [h, s, v] = hexToHsv(hex);
      expect(hsvToHex(h, s, v)).toBe(hex);
    }
    expect(hexToHsv("#ff0000")).toEqual([0, 1, 1]);
    expect(hsvToHex(240, 1, 1)).toBe("#0000ff");
  });

  test("a stored custom color survives normalizing and paints the symbol", () => {
    expect(normalizeAppearance({ color: "#ABCDEF" }).color).toBe("#abcdef");
    expect(normalizeAppearance({ color: "#abc" }).color).toBeUndefined();
    expect(normalizeAppearance({ color: "teal" }).color).toBe("teal");
    const [top, bottom] = customGradient("#abcdef");
    expect(appearanceStyle({ color: "#abcdef" })).toEqual({ "--av-top": top, "--av-bottom": bottom } as never);
  });
});

describe("a sleeping agent (paused until its plan or budget is back)", () => {
  /** Each z drawn: the points of its one stroke, in the body's own space. */
  const zs = (t?: number) => {
    const out: [number, number][][] = [];
    let line: [number, number][] = [];
    const ctx = {
      strokeStyle: "",
      lineWidth: 0,
      lineCap: "",
      lineJoin: "",
      beginPath: () => {
        line = [];
      },
      moveTo: (x: number, y: number) => line.push([x, y]),
      lineTo: (x: number, y: number) => line.push([x, y]),
      stroke: () => out.push(line),
    };
    drawSleep(ctx as never, 16, undefined, "#000000", t);
    return out;
  };
  test("eyes closed and still without time; two z's, the high one coming and going with it", () => {
    expect(sleepPose(undefined).expression).toBe("closed");
    expect(sleepPose(undefined).squash).toBe(0);
    expect(zs()).toHaveLength(2);
    expect(zs(0)).toHaveLength(1);
    expect(zs(0.9)).toHaveLength(2);
    expect(zs(1.7)).toHaveLength(2);
    // A z: across, back down the diagonal, across again.
    for (const z of zs()) {
      expect(z).toHaveLength(4);
      const [a, b, c, d] = z as [[number, number], [number, number], [number, number], [number, number]];
      expect([a[1] === b[1], c[1] === d[1], b[0] > c[0], d[0] > c[0]]).toEqual([true, true, true, true]);
    }
  });
  test("the zz stay inside a tile's room around a bare head (4.8 cells above, 4.1 right) and off the face", () => {
    for (const [x, y] of zs().flat()) {
      expect(y).toBeGreaterThanOrEqual(-4.8);
      expect(x).toBeLessThanOrEqual(16 + 4.1);
      expect(x).toBeGreaterThanOrEqual(14);
    }
    expect(SLEEP_SPOTS).toHaveLength(2);
  });
});

describe("what an accessory reaches above the body", () => {
  test("each one's top, drawn with the head lifted a row, within it; none passes the room every avatar leaves", () => {
    for (const [name, accessory] of Object.entries(ACCESSORIES)) {
      // The highest point of its shapes, in the body's sixteenths: a line's half width and an ellipse's long radius count.
      const tops = accessory.shapes.map((shape) =>
        shape.k === "e"
          ? shape.cy - Math.max(shape.rx, shape.ry)
          : Math.min(...shape.pts.map(([, y]) => y)) - (shape.k === "l" ? shape.w / 2 : 0),
      );
      const top = Math.min(0, ...tops);
      const above = top < 0 ? -(top - 1) / 16 : 0;
      expect({ name, above: above <= accessoryTop(name as never) + 1e-9 }).toEqual({ name, above: true });
    }
    expect(accessoryTop("none")).toBe(0);
    expect(accessoryTop("armilla")).toBe(0);
    expect(Math.max(...Object.keys(ACCESSORIES).map((name) => accessoryTop(name as never)))).toBeLessThanOrEqual(
      ACCESSORY_REACH.top,
    );
  });

  test("a drawn accessory puts ink where its shapes are and nowhere else", () => {
    const calls: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, key: string) => (key in target ? target[key] : (..._args: unknown[]) => void calls.push(key)),
      set: (target, key: string, value) => {
        target[key] = value;
        return true;
      },
    });
    drawAccessory(ctx as never, 16, "rocket", { head: [0, 0] } as never);
    expect(calls.filter((c) => c === "fill").length).toBe(ACCESSORIES.rocket.shapes.filter((s) => s.k !== "l").length);
    expect(accessoryAt("rocket", 11.6, -2.3)).toBe(ACCESSORY_PALETTE.blueLight);
    expect(accessoryAt("rocket", 2, -2.3)).toBeUndefined();
    expect(accessoryAt("none", 8, -2)).toBeUndefined();
  });
});

describe("an agent's @mention tone", () => {
  const colors = [...Object.keys(AGENT_GRADIENTS), "#ffff00", "#00ffff", "#ff0000", "#101010", "#808080", "#f0f0f0"];

  test("passes WCAG AA in both themes, for every preset and for custom colors at the extremes", () => {
    for (const color of colors) {
      for (const dark of [false, true]) {
        const { ink, background } = mentionTone(color, dark);
        expect(contrastOf(ink, background)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("a light tint in the light theme, a dark one in the dark, and each agent keeps its own", () => {
    expect(luminance(mentionTone("rose").background)).toBeGreaterThan(0.6);
    expect(luminance(mentionTone("rose", true).background)).toBeLessThan(0.2);
    expect(mentionTone("rose").background).not.toBe(mentionTone("teal").background);
    expect(mentionTone("rose").ink).not.toBe(mentionTone("teal").ink);
  });

  test("contrastOf is the WCAG ratio", () => {
    expect(contrastOf("#000000", "#ffffff")).toBeCloseTo(21);
    expect(contrastOf("#ffffff", "#ffffff")).toBe(1);
  });
});

describe("a workspace's accent is its default agent color (ADR 0193)", () => {
  test("sky resolves to the accent's pair everywhere it is drawn, back to Orbit's blue when cleared", async () => {
    const {
      AGENT_GRADIENTS: G,
      gradientOf,
      mentionTone,
      setSkyColors,
      spriteBody,
    } = await import("../src/agent/engine.js");
    const { accentSky, contrastRatio } = await import("@cyryx-orbit/tokens/accent");
    const sky = gradientOf("sky");
    const rose = gradientOf("rose");
    const custom = gradientOf("#123456");
    const pair = accentSky("#7c3aed");
    setSkyColors(pair);
    try {
      expect(gradientOf("sky")).toEqual(pair);
      expect(gradientOf(undefined)).toEqual(pair);
      expect(agentGradient()).toEqual(pair);
      expect(spriteBody("sky")).not.toBe("#04203f");
      expect(mentionTone("sky").ink).not.toBe(mentionTone("rose").ink);
      // An agent's own color stays its own.
      expect(gradientOf("rose")).toEqual(rose);
      expect(gradientOf("#123456")).toEqual(custom);
    } finally {
      setSkyColors(null);
    }
    expect(gradientOf("sky")).toEqual(sky);
    expect(G.sky).toEqual(["#a9c4ff", "#2453cc"]);
    expect(spriteBody("sky")).toBe("#04203f");
    // Agents' white eyes and text read on the bottom whatever was picked.
    for (const hex of ["#fdfdfd", "#050505", "#ffff00"])
      expect(contrastRatio(accentSky(hex)[1], "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the agent is a small planet", () => {
  test("every preset has a surface, and a custom color takes its closest preset's", async () => {
    const { PLANET_KINDS, planetKind } = await import("../src/agent/engine.js");
    for (const name of Object.keys(AGENT_GRADIENTS)) expect(PLANET_KINDS[name as never]).toBeTruthy();
    expect(planetKind("#e0457b")).toBe(PLANET_KINDS.rose);
    expect(planetKind(undefined)).toBe(PLANET_KINDS.sky);
  });

  test("the eyes are dark where they read on the body, white on a body too deep for them", async () => {
    const { eyeInk, PLANET_EYE } = await import("../src/agent/engine.js");
    for (const color of [...Object.keys(AGENT_GRADIENTS), "#ffff00", "#101030", "#000000", "#ffffff"]) {
      const ink = eyeInk(color);
      expect(contrastOf(ink, bodyTones(color)[2] ?? "")).toBeGreaterThanOrEqual(ink === PLANET_EYE ? 3 : 1.5);
    }
    expect(eyeInk("amber")).toBe(PLANET_EYE);
    expect(eyeInk("#101030")).toBe(EYE_COLOR);
  });

  test("the satellite's orbit stays within the room the avatar leaves, and the far half is behind the body", async () => {
    const { satelliteAt } = await import("../src/agent/engine.js");
    for (let a = 0; a < Math.PI * 2; a += 0.1) {
      const p = satelliteAt(a);
      expect(p.x).toBeGreaterThanOrEqual(-ACCESSORY_REACH.left);
      expect(p.x).toBeLessThanOrEqual(1 + ACCESSORY_REACH.right);
      expect(p.behind).toBe(Math.sin(a) < 0);
    }
  });

  test("waiting on a person holds the satellite in front, signal red, with a ping", async () => {
    const { satelliteFor } = await import("../src/agent/live");
    const { SATELLITE_COLORS, satelliteAt } = await import("../src/agent/engine.js");
    const sat = satelliteFor("waiting", 1, 3, false);
    expect(sat?.color).toBe(SATELLITE_COLORS.waiting);
    expect(satelliteAt(sat?.angle ?? 0).behind).toBe(false);
    expect(sat?.ping).toBeDefined();
    expect(satelliteFor("idle", 1, 3, false, false)?.color).not.toBe(SATELLITE_COLORS.idle);
    expect(satelliteFor("idle", 1, 3, true)?.angle).toBe(satelliteFor("idle", 2, 9, true)?.angle);
  });
});

describe("every world", () => {
  test("draws whole on a recording canvas, with and without a satellite on either side of it", () => {
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, key: string) =>
        key in target
          ? target[key]
          : key === "createLinearGradient" || key === "createRadialGradient"
            ? () => ({ addColorStop: () => {} })
            : () => {},
      set: (target, key: string, value) => {
        target[key] = value;
        return true;
      },
    });
    for (const world of AGENT_WORLDS)
      for (const satellite of [undefined, { color: "#fff", angle: -0.75 }, { color: "#fff", angle: 0.9, ping: 0.5 }])
        expect(() => drawAgent(ctx as never, 0, 0, 48, { color: "sky", world, satellite } as never)).not.toThrow();
  });
});
