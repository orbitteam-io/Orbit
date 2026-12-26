import { expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ALYA_ID, createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

test("Orbi settings preview a language without saving, stop on change, and reload the saved speaker", async () => {
  const state = seedState();
  state.authConfig = { readAloud: ["pt-BR", "en"] };
  const api = createFakeApi(state);
  const writes: string[][] = [];
  const played: string[] = [];
  let stops = 0;
  let saved = "pf_dora";
  api.agents.voices = async () => [
    { language: "pt-BR", selected: saved, options: ["pf_dora", "pm_alex"] },
    { language: "en", selected: "af_heart", options: ["af_heart"] },
  ];
  api.agents.saveVoice = async (org, id, lang, speaker) => {
    writes.push([org, id, lang, speaker]);
    saved = speaker;
    return { speaker };
  };
  api.agents.sampleVoice = (org, id, lang, voice) => [org, id, lang, voice].join("/");
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Audio");
  class Sample extends EventTarget {
    constructor(private url: string) {
      super();
    }
    async play() {
      played.push(this.url);
    }
    pause() {
      stops++;
    }
    removeAttribute() {}
  }
  const open = async (reload = false) => {
    await renderApp(`/org/${ORG_ID}/agents/${ALYA_ID}?tab=settings`, { api, reload });
    await settle(10);
    return within(screen().getByRole("group", { name: "Voz do Orbi" }));
  };
  try {
    Object.defineProperty(globalThis, "Audio", { configurable: true, value: Sample });
    const picker = await open();
    const voice = picker.getByLabelText("Voz") as HTMLSelectElement;
    const lang = picker.getByLabelText("Idioma da amostra") as HTMLSelectElement;
    const save = picker.getByRole("button", { name: "Salvar" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await act(async () => fireEvent.change(voice, { target: { value: "pm_alex" } }));
    await act(async () => fireEvent.click(picker.getByRole("button", { name: "Ouvir" })));
    expect(played).toEqual([[ORG_ID, ALYA_ID, "pt-BR", "pm_alex"].join("/")]);
    expect(writes).toHaveLength(0);
    await act(async () => fireEvent.change(lang, { target: { value: "en" } }));
    expect(stops).toBe(1);
    expect(voice.value).toBe("af_heart");
    await act(async () => fireEvent.change(lang, { target: { value: "pt-BR" } }));
    expect(voice.value).toBe("pf_dora");
    await act(async () => fireEvent.change(voice, { target: { value: "pm_alex" } }));
    await act(async () => fireEvent.click(save));
    await settle(8);
    expect(writes).toEqual([[ORG_ID, ALYA_ID, "pt-BR", "pm_alex"]]);
    cleanup();
    const reopened = await open(true);
    expect((reopened.getByLabelText("Voz") as HTMLSelectElement).value).toBe("pm_alex");
    await act(async () => fireEvent.click(reopened.getByRole("button", { name: "Ouvir" })));
    cleanup();
    expect(stops).toBe(2);
  } finally {
    cleanup();
    if (previous) Object.defineProperty(globalThis, "Audio", previous);
    else Reflect.deleteProperty(globalThis, "Audio");
  }
});
