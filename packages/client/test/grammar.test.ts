import { expect, test } from "bun:test";
import { resources } from "@cyryx-orbit/i18n";
import i18next from "i18next";
import { agentGrammar } from "../src/lib/grammar";

test("an agent's gender is an i18next context: female for names ending in a, none for the rest", () => {
  expect(agentGrammar("Alya")).toEqual({ name: "Alya", context: "female" });
  expect(agentGrammar("Vega")).toEqual({ name: "Vega", context: "female" });
  // The onboarding's marketing agent (ADR 0264): "a Gaia", whatever the case it is written in.
  expect(agentGrammar("Gaia")).toEqual({ name: "Gaia", context: "female" });
  expect(agentGrammar("GAIA")).toEqual({ name: "GAIA", context: "female" });
  expect(agentGrammar("Tycho")).toEqual({ name: "Tycho", context: undefined });
  expect(agentGrammar("Cosmo")).toEqual({ name: "Cosmo", context: undefined });
});

test("a pt-BR `key_female` reads through `t`; English and a language without it keep the base key", () => {
  const t = (lng: string) => {
    const instance = i18next.createInstance();
    void instance.init({ lng, fallbackLng: "en", resources, initAsync: false });
    return instance.t.bind(instance) as (key: string, o: object) => string;
  };
  expect(t("pt-BR")("chat.joined.tip", agentGrammar("Alya"))).toContain("a Alya");
  expect(t("pt-BR")("chat.joined.tip", agentGrammar("Tycho"))).toContain("o Tycho");
  expect(t("en")("noAi.agent", agentGrammar("Alya"))).toBe("Alya won't reply because she has no AI connected.");
  // ko has no `_female` form: Alya reads its base key.
  const ko = (resources.ko.translation as { noAi: { agent: string } }).noAi.agent;
  expect(t("ko")("noAi.agent", agentGrammar("Alya"))).toBe(ko.replace("{{name}}", "Alya"));
});
