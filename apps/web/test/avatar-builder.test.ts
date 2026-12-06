import { describe, expect, test } from "bun:test";
import { en, ptBR } from "@cyryx-orbit/i18n";
import { decodeRecipe, encodeRecipe, PERSON_DEFAULT, PERSON_FIELDS, recipeOfUrl } from "@cyryx-orbit/ui";
import { NAMED_FIELDS } from "@/components/AvatarBuilder";

describe("avatar builder", () => {
  test("every option shown with a name has one, in English and pt-BR", () => {
    for (const strings of [en, ptBR]) {
      const names = strings.portrait.options as Record<string, Record<string, string>>;
      for (const field of NAMED_FIELDS)
        expect(Object.keys(names[field] ?? {}).sort()).toEqual([...PERSON_FIELDS[field]].sort());
    }
  });

  test("a star travels as its code, and a first portrait still reads as a star of its own", () => {
    const star = { ...PERSON_DEFAULT, light: "pulsar", shine: "rings", extra: "crown", bg: "rose" };
    expect(decodeRecipe(encodeRecipe(star))).toEqual(star);
    expect(encodeRecipe(star).startsWith("2.")).toBe(true);
    const first = "1.f.s4.wavy.brown.none.none.none.hoops.none.none.none.soft.none.green.dress.wine.smile.rose";
    const read = recipeOfUrl(`/api/app/avatars/u/0123456789abcdef.png#px=${first}`);
    expect(read).toMatchObject({ bg: "rose", eyes: "round", mouth: "smile" });
    expect(recipeOfUrl(`/x.png#px=${first}`)).toEqual(read);
    expect(PERSON_FIELDS.light as readonly string[]).toContain(read?.light ?? "");
  });
});
