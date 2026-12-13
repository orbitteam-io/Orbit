import { expect, test } from "bun:test";
import { AGENT_ORBIS, normalizeAppearance, orbiOwnColor } from "@cyryx-orbit/tokens/look";
import { catalogId } from "../src/agent/collection-art";
import {
  activeOrbis,
  collectionMembers,
  displayColor,
  displays,
  numberedTint,
  orbitCollections,
  visibleOrbi,
} from "../src/agent/orbit-collection";
import { randomAppearance } from "../src/components/AgentLook";

test("31 choices cover all saved IDs without modifying existing agent records", () => {
  const ids = orbitCollections.flatMap(collectionMembers);
  expect(orbitCollections).toEqual(["Celestial", "Cosmic"]);
  expect(ids).toEqual(AGENT_ORBIS.slice(0, 31));
  expect(collectionMembers("Cosmic")).toHaveLength(25);
  expect(new Set(ids).size).toBe(31);
  expect(Object.keys(displays)).toEqual(collectionMembers("Celestial"));
  for (const [index, id] of AGENT_ORBIS.entries()) {
    const expected = ids[index < 31 ? index : index - 25];
    if (!expected) throw new Error("missing Cosmic counterpart");
    expect(visibleOrbi(id)).toBe(expected);
    expect(displayColor(id, "#135abc")).toBe("#135abc");
    expect(displayColor(id, orbiOwnColor(id))).toBe(orbiOwnColor(visibleOrbi(id)));
    const original = Object.freeze({ orbi: id, color: orbiOwnColor(id), name: "Argo", world: "moon" });
    expect(catalogId(original)).toBe(expected);
    expect(catalogId(normalizeAppearance(original))).toBe(expected);
  }
  expect(new Set(ids.slice(6).map((id) => numberedTint(id, orbiOwnColor(id)))).size).toBe(25);
  for (let i = 0; i < 31; i++) {
    const choice = ids[i];
    if (!choice) throw new Error("missing choice");
    expect(randomAppearance({}, () => (i + 0.5) / 31, activeOrbis).orbi).toBe(choice);
  }
  expect(randomAppearance({}, () => 0.9999).orbi).toBe("orb-50");
});
test("only the navigator has the ring, including drafts and malformed looks", () => {
  expect(catalogId({ name: "Kepler", orbi: "kepler" })).toBeUndefined();
  expect(catalogId({ navigator: true, orbi: "argo" })).toBe("kepler");
  expect(catalogId({ world: "ring" })).toBe("argo");
  expect(catalogId({ name: "Vega", orbi: "orb-32" })).toBe("orb-07");
  expect(catalogId({ name: "Somebody", orbi: "cosmo" })).toBe("cosmo");
  expect(numberedTint("orb-31", "#135abc")).toBe("#135abc");
});
