import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { type Caller, callVoice, responders } from "../src/lib/orbi-call";
import { ALYA_ID, createFakeApi, ENG_ID, KEPLER_ID, ORG_ID, seedDm, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

const first: Caller = {
  agentId: ALYA_ID,
  name: "Alya",
  target: "one",
  provider: "ChatGPT",
  billing: "plan",
  model: "Codex",
};
const second: Caller = { ...first, agentId: KEPLER_ID, name: "Kepler", target: "two" };
const paid: Caller = { ...first, agentId: "paid", name: "Echo", target: "three", billing: "api" };
const original = globalThis.fetch;
const restore: (() => void)[] = [];
afterEach(() => {
  cleanup();
  globalThis.fetch = original;
  for (const undo of restore.splice(0)) undo();
});
function install(key: string, value: unknown) {
  const prev = Object.getOwnPropertyDescriptor(window, key);
  Object.defineProperty(window, key, { configurable: true, value });
  restore.push(() => {
    if (prev) Object.defineProperty(window, key, prev);
    else Reflect.deleteProperty(window, key);
  });
}

test("group routing handles spoken names, multi-mentions, Portuguese, ambiguity and a private default", () => {
  const junior = { ...paid, name: "Alya Jr." };
  const group = [first, second, junior];
  expect(responders("Hey Alya Jr., hello", group, "one")).toEqual([junior]);
  expect(responders("@Alya and @Kepler?", group, "mentions")).toEqual([first, second]);
  expect(responders("Oi todos, vamos?", group, "one")).toEqual(group);
  expect(responders("olá, qual o plano?", group, "one")).toEqual([first]);
  expect(responders("anyone?", group, "mentions")).toEqual([]);
  expect(responders("@someone, hi", group, "everyone")).toEqual([]);
  expect(responders("Alya, hi", [first, { ...second, name: "Alya" }], "one")).toEqual([]);
});

test("only speech resolves unambiguous transcription variants before the default Orbi", () => {
  const group = [first, second];
  expect(responders("Alia, how many days are in a week?", group, "two", true)).toEqual([first]);
  expect(responders("Oi, Ália, vamos?", group, "two", true)).toEqual([first]);
  expect(responders("Alia, hi", group, "two")).toEqual([second]);
  expect(responders("@Alia, hi", group, "one", true)).toEqual([]);
  expect(responders("Alia, hi", [first, { ...second, name: "Alia" }], "one", true)).toEqual([
    { ...second, name: "Alia" },
  ]);
  expect(responders("Alia, hi", [first, { ...second, name: "Ália" }], "one", true)).toEqual([]);
  expect(responders("Alia, hi", [{ ...first, billing: "api" }, second], "two", true)).toEqual([]);
});

type Turn = {
  callId?: string;
  turnId?: string;
  target: string;
  allowApi: boolean;
  question: string;
  history: unknown[];
};
let heard: Speech | undefined;
class Speech {
  static async available() {
    return "available";
  }
  processLocally = false;
  onresult?: (event: unknown) => void;
  start() {
    heard = this;
  }
  abort() {
    if (heard === this) heard = undefined;
  }
}
const room = () => within(screen().getByRole("region", { name: "Chamada com Orbis" }));
const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(4);
};
const button = (name: string) => room().getByRole("button", { name });
async function open(run?: (signal: AbortSignal) => Promise<Response>, admission?: Promise<void>, channel = false) {
  const bodies: Turn[] = [];
  const operations: { op: string; id?: string; channelId: string; targets?: string[] }[] = [];
  let saved = false;
  const record = {
    id: "",
    startedAt: "2026-12-15T10:00:00.000Z",
    endedAt: "2026-12-15T10:01:05.000Z",
    participants: [first, second],
    turnCount: 1,
  };
  const spoken: string[] = [];
  install("SpeechRecognition", Speech);
  install(
    "SpeechSynthesisUtterance",
    class {
      constructor(public text: string) {}
    },
  );
  install("speechSynthesis", {
    getVoices: () => [{ lang: "pt-BR", localService: true }],
    addEventListener() {},
    removeEventListener() {},
    cancel() {},
    speak(u: { text: string; onend: () => void }) {
      spoken.push(u.text);
      queueMicrotask(() => u.onend?.());
    },
  });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/lens")) return Response.json({ agents: [first, second, paid] });
    if (String(input).endsWith("/lens/calls")) {
      const data = JSON.parse(String(init?.body));
      operations.push(data);
      if (data.op === "start") {
        record.id = data.id;
        await admission;
      }
      if (data.op === "end" && record.id === data.id) saved = true;
      if (data.op === "delete") saved = false;
      if (data.op === "list") return Response.json({ calls: saved ? [record] : [], next: null });
      if (data.op === "read")
        return Response.json({
          call: record,
          turns: bodies
            .filter((b) => b.callId === record.id)
            .map((b) => ({
              turnId: b.turnId,
              question: b.question,
              agentId: b.target === first.target ? first.agentId : second.agentId,
              createdAt: record.startedAt,
              status: "answered",
              answer: "Reply " + b.target,
            })),
        });
      return Response.json({ ok: true });
    }
    if (!String(input).endsWith("/lens/live")) throw new Error("Unexpected request");
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    return run ? run(init?.signal as AbortSignal) : Response.json({ answer: "Reply " + body.target });
  }) as typeof fetch;
  const state = seedState({ authConfig: { pilotSurfaces: ["lens"] } });
  seedDm(state, { type: "agent", id: ALYA_ID });
  const app = await renderApp(channel ? `/org/${ORG_ID}/c/${ENG_ID}` : `/org/${ORG_ID}/dm/agent/${ALYA_ID}`, {
    api: createFakeApi(state),
  });
  await settle(9);
  await click(screen().getByRole("button", { name: "Chamar Orbis por voz ou vídeo" }));
  await screen().findByRole("region", { name: "Chamada com Orbis" });
  await room().findByLabelText("Alya");
  return { bodies, spoken, operations, ...app };
}
async function say(text: string) {
  expect(heard?.processLocally).toBe(true);
  await act(async () => heard?.onresult?.({ results: [{ isFinal: true, 0: { transcript: text } }] }));
  await settle(6);
}
function privateCamera(getUserMedia: (constraints: MediaStreamConstraints) => Promise<unknown>) {
  const prototype = Object.getPrototypeOf(document.createElement("video"));
  const src = Object.getOwnPropertyDescriptor(prototype, "srcObject");
  const saved = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(prototype, "srcObject", { configurable: true, writable: true, value: null });
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  restore.push(() => {
    if (src) Object.defineProperty(prototype, "srcObject", src);
    else Reflect.deleteProperty(prototype, "srcObject");
    if (saved) Object.defineProperty(navigator, "mediaDevices", saved);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  });
}

test("private camera is opt-in, local, muted, independent of audio and released when hidden", async () => {
  const { bodies, operations } = await open();
  let stops = 0;
  const requests: MediaStreamConstraints[] = [];
  const track = Object.assign(new window.EventTarget(), { stop: () => stops++ });
  const media = { getTracks: () => [track], getVideoTracks: () => [track] };
  privateCamera(async (constraints) => {
    requests.push(constraints);
    if (requests.length === 1) throw new Error("Permission denied");
    return media;
  });
  await click(button("Iniciar chamada"));
  expect(requests).toHaveLength(0);
  const before = operations.length;
  await click(button("Ligar câmera"));
  expect(room().getByText(/Câmera indisponível/)).toBeTruthy();
  await click(button("Ligar câmera"));
  expect(requests[1]).toEqual({ audio: false, video: { facingMode: "user" } });
  const video = room().getByLabelText("Seu vídeo local") as HTMLVideoElement;
  expect(Object.is(video.srcObject, media)).toBe(true);
  expect(video.muted).toBe(true);
  expect(operations).toHaveLength(before);
  expect(bodies).toHaveLength(0);
  await say("Alya, vamos?");
  expect(bodies).toHaveLength(1);
  expect(Object.keys(bodies[0] ?? {})).not.toContain("video");
  await click(button("Desligar câmera"));
  expect(stops).toBe(1);
  expect(video.srcObject).toBeNull();
  await click(button("Ligar câmera"));
  await act(async () => track.dispatchEvent(new window.Event("ended")));
  expect(stops).toBe(2);
  expect(room().getByText(/Câmera indisponível/)).toBeTruthy();
  await click(button("Ligar câmera"));
  await act(async () => window.dispatchEvent(new window.Event("offline")));
  await act(async () => window.dispatchEvent(new window.Event("online")));
  expect(stops).toBe(3);
  expect(document.querySelector(".oc-self")).toBeNull();
  await click(button("Ligar câmera"));
  await click(button("Minimizar chamada"));
  expect(stops).toBe(4);
  await click(button("Encerrar chamada"));
});

test("a camera permission arriving after hangup releases the stream immediately", async () => {
  await open();
  let resolveCamera!: (value: unknown) => void;
  privateCamera(
    () =>
      new Promise((resolve) => {
        resolveCamera = resolve;
      }),
  );
  await click(button("Iniciar chamada"));
  await click(button("Ligar câmera"));
  await click(button("Encerrar chamada"));
  let stops = 0;
  await act(async () =>
    resolveCamera({ getTracks: () => [Object.assign(new window.EventTarget(), { stop: () => stops++ })] }),
  );
  expect(stops).toBe(1);
  expect(document.querySelector(".oc-self")).toBeNull();
});

test("sharing a channel call is opt-in and returning to the host does not open another microphone", async () => {
  const app = await open(undefined, undefined, true);
  const socket = app.sockets.last();
  await act(async () => socket.open());
  await settle(3);
  const opt = room().getByLabelText("Permitir que membros do canal entrem") as HTMLInputElement;
  expect(opt.checked).toBe(false);
  expect(room().getByText(/A câmera e a tela/)).toBeTruthy();
  await click(opt);
  let streams = 0,
    stops = 0;
  const track = { enabled: true, stop: () => stops++ };
  let cameraRequests = 0;
  let cameraStops = 0;
  let displayStops = 0;
  const camera = { enabled: true, stop: () => cameraStops++ };
  const display = { stop: () => displayStops++, onended: null as null | (() => void) };
  const video = new Set<typeof camera>();
  // The DOM shim does not accept synthetic MediaStreams in its native srcObject setter.
  const prototype = Object.getPrototypeOf(document.createElement("video"));
  const src = Object.getOwnPropertyDescriptor(prototype, "srcObject");
  Object.defineProperty(prototype, "srcObject", { configurable: true, writable: true, value: null });
  restore.push(() => {
    if (src) Object.defineProperty(prototype, "srcObject", src);
    else Reflect.deleteProperty(prototype, "srcObject");
  });
  const saved = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async ({ video: requested }: MediaStreamConstraints) => {
        if (requested) {
          cameraRequests++;
          if (cameraRequests === 1) throw new Error("Permission denied");
          return { getVideoTracks: () => [camera] };
        }
        streams++;
        return {
          getAudioTracks: () => [track],
          getTracks: () => [track, ...video],
          getVideoTracks: () => [...video],
          addTrack: (item: typeof camera) => video.add(item),
          removeTrack: (item: typeof camera) => video.delete(item),
        };
      },
      getDisplayMedia: async () => ({ getVideoTracks: () => [display] }),
    },
  });
  restore.push(() => {
    if (saved) Object.defineProperty(navigator, "mediaDevices", saved);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  });
  const base = globalThis.fetch;
  const states: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).endsWith("/call")) return base(input, init);
    const data = JSON.parse(String(init?.body));
    states.push(data.state);
    socket.push({
      type: "event",
      channelId: ENG_ID,
      event: {
        ...data,
        type: "call.presence",
        channelId: ENG_ID,
        userId: "u-walter",
        name: "Walter",
        orbis: [{ agentId: ALYA_ID, name: "Alya" }],
      },
    });
    return Response.json({ iceServers: [] });
  }) as typeof fetch;
  await click(button("Iniciar chamada"));
  await settle(6);
  expect(states[0]).toBe("join");
  await click(button("Minimizar chamada"));
  await click(within(document.querySelector(".ovc-banner") as HTMLElement).getByRole("button", { name: "Voltar" }));
  expect(button("Minimizar chamada")).toBeTruthy();
  expect(streams).toBe(1);
  await click(button("Silenciar"));
  expect(track.enabled).toBe(false);
  expect(cameraRequests).toBe(0);
  await click(button("Ligar câmera"));
  expect(room().getByText("Não foi possível acessar a câmera.")).toBeTruthy();
  await click(button("Ligar câmera"));
  expect(document.querySelector(".ovc-guest video")).toBeTruthy();
  await click(button("Compartilhar tela"));
  expect(button("Desligar câmera").hasAttribute("disabled")).toBe(true);
  await act(async () => display.onended?.());
  expect(button("Desligar câmera").hasAttribute("disabled")).toBe(false);
  await click(button("Desligar câmera"));
  expect(cameraStops).toBe(1);
  expect(document.querySelector(".ovc-guest video")).toBeNull();
  await click(button("Compartilhar tela"));
  expect(track.enabled).toBe(false);
  expect(streams).toBe(1);
  await click(button("Encerrar chamada"));
  expect(displayStops).toBe(2);
  expect(stops).toBe(1);
  expect(states.at(-1)).toBe("leave");
});
test("group calls resume listening, keep recent context and stop capture after hanging up", async () => {
  const { bodies, spoken } = await open();
  await click(room().getByLabelText("Kepler"));
  await click(button("Iniciar chamada"));
  await say("Todos, vamos?");
  expect(bodies.map((b) => b.target)).toEqual(["one", "two"]);
  expect(bodies[1]?.history).toHaveLength(1);
  expect(spoken).toEqual(["Reply one", "Reply two"]);
  await click(button("Minimizar chamada"));
  await say("Kepler, continue");
  expect(bodies.map((b) => b.target)).toEqual(["one", "two", "two"]);
  expect(bodies.every((b) => !b.allowApi)).toBe(true);
  await click(button("Silenciar"));
  expect(heard).toBeUndefined();
  await click(button("Encerrar chamada"));
  expect(room().getByText("Chamada encerrada")).toBeTruthy();
  expect(room().getByText("Kepler, continue")).toBeTruthy();
  await click(button("Concluir"));
  expect(screen().queryByRole("region", { name: "Chamada com Orbis" })).toBeNull();
});
test("one channel phone, inline captions and private plan redial with fresh context", async () => {
  const { operations, bodies } = await open(undefined, undefined, true);
  expect(screen().queryByRole("button", { name: "Chamada de voz ou vídeo" })).toBeNull();
  await click(button("Iniciar chamada"));
  expect(document.querySelector(".oc-surface .orbi-call[data-live]")).toBeTruthy();
  await click(button("Legendas"));
  expect(room().queryByRole("log")).toBeNull();
  await click(button("Legendas"));
  await say("Alya, vamos?");
  await click(button("Encerrar chamada"));
  await click(button("Ligar novamente"));
  await say("Alya, oi");
  expect(operations.filter((o) => o.op === "start")).toHaveLength(2);
  expect(bodies.at(-1)?.history).toEqual([]);
  await click(button("Encerrar chamada"));
});
test("closing a connecting room discards the unaccepted call without starting the microphone", async () => {
  const admission = Promise.withResolvers<void>();
  const { operations } = await open(undefined, admission.promise);
  await click(button("Iniciar chamada"));
  await click(button("Fechar"));
  await act(async () => admission.resolve());
  await settle(6);
  expect(operations.filter((o) => o.op === "end")).toHaveLength(0);
  expect(operations.find((o) => o.op === "delete")?.id).toBe(operations.find((o) => o.op === "start")?.id);
  expect(heard).toBeUndefined();
});
test("page suspension ends the live session once and restoration cannot silently send", async () => {
  const { operations, bodies } = await open();
  await click(button("Iniciar chamada"));
  expect(heard).toBeDefined();
  await act(async () => window.dispatchEvent(new window.Event("pagehide")));
  await act(async () => window.dispatchEvent(new window.Event("pageshow")));
  await settle(4);
  expect(heard).toBeUndefined();
  expect(operations.filter((o) => o.op === "end")).toHaveLength(1);
  expect(room().getByText("Chamada encerrada")).toBeTruthy();
  expect(bodies).toHaveLength(0);
});
test("one private record per connected call, only spoken turns, no transcript replay and confirmed deletion", async () => {
  const { bodies, operations } = await open();
  expect(operations.filter((o) => o.op === "start")).toHaveLength(0);
  await click(room().getByLabelText("Kepler"));
  await click(button("Iniciar chamada"));
  await say("Todos, bom dia");
  const start = operations.find((o) => o.op === "start");
  expect(start?.targets).toEqual(["one", "two"]);
  expect(bodies[0]?.callId).toBe(start?.id);
  expect(bodies[0]?.turnId).toBeTruthy();
  expect(bodies[0]?.turnId).toBe(bodies[1]?.turnId);
  await click(button("Silenciar"));
  const field = room().getByLabelText("Sua fala");
  await act(async () => fireEvent.change(field, { target: { value: "Typed only" } }));
  await click(button("Enviar"));
  expect(bodies.at(-1)?.callId).toBeUndefined();
  expect(bodies.at(-1)?.turnId).toBeUndefined();
  await click(button("Encerrar chamada"));
  await click(button("Concluir"));
  expect(operations.filter((o) => o.op === "end")).toHaveLength(1);
  const row = await screen().findByRole("button", { name: /Chamada com Alya, Kepler.*1:05/ });
  await click(row);
  const dialog = within(screen().getByRole("dialog", { name: "Chamada com Alya, Kepler" }));
  expect(dialog.getAllByText("Todos, bom dia")).toHaveLength(1);
  expect(dialog.queryByText("Typed only")).toBeNull();
  expect(dialog.getByText("Reply two")).toBeTruthy();
  await click(dialog.getByRole("button", { name: "Excluir registro" }));
  expect(operations.some((o) => o.op === "delete")).toBe(false);
  await click(dialog.getByRole("button", { name: "Excluir" }));
  expect(operations.find((o) => o.op === "delete")?.id).toBe(start?.id);
  expect(screen().queryByText("Chamada com Alya, Kepler")).toBeNull();
  await click(screen().getByRole("button", { name: "Chamar Orbis por voz ou vídeo" }));
  await room().findByLabelText("Alya");
  await click(button("Iniciar chamada"));
  await say("Outra conversa");
  expect(bodies.at(-1)?.history).toEqual([]);
  expect(bodies.at(-1)?.callId).not.toBe(start?.id);
});
test("a muted call transmits only a finalized push-to-talk turn on release, then stays muted", async () => {
  const { bodies } = await open();
  await click(button("Iniciar sem microfone"));
  await click(button("Iniciar chamada"));
  expect(heard).toBeUndefined();
  const hold = button("Segure para falar");
  await act(async () => fireEvent.keyDown(hold, { key: " " }));
  await say("Alya, olá");
  expect(bodies).toHaveLength(0);
  await act(async () => fireEvent.keyUp(hold, { key: " " }));
  await settle(4);
  expect(bodies.map((b) => b.question)).toEqual(["Alya, olá"]);
  expect(heard).toBeUndefined();
  await act(async () => fireEvent.keyDown(button("Segure para falar"), { key: " " }));
  await say("Descartar");
  await act(async () => fireEvent.keyDown(button("Solte para enviar"), { key: "Escape" }));
  expect(bodies).toHaveLength(1);
  expect(heard).toBeUndefined();
});
test("API opt-in is required and an interrupted turn cannot speak late or dispatch another responder", async () => {
  let signal: AbortSignal | undefined;
  let finish: ((r: Response) => void) | undefined;
  const { bodies, spoken } = await open((s) => {
    signal = s;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  await click(room().getByLabelText("Echo"));
  expect(button("Iniciar chamada").hasAttribute("disabled")).toBe(true);
  await click(room().getByLabelText(/Permitir cobranças/));
  await click(button("Iniciar chamada"));
  await say("Todos, olá");
  expect(bodies).toHaveLength(1);
  await click(button("Interromper"));
  expect(signal?.aborted).toBe(true);
  await act(async () => finish?.(Response.json({ answer: "Late" })));
  await settle(5);
  expect(spoken).toEqual([]);
  expect(bodies).toHaveLength(1);
  await say("Echo, agora");
  expect(bodies.at(-1)?.allowApi).toBe(true);
  cleanup();
  expect(signal?.aborted).toBe(true);
});

test("eight callers have distinct voice slots, independent of invite order", () => {
  const members = Array.from({ length: 8 }, (_, i) => ({ ...first, agentId: String(i * 8) }));
  const slots = members.map((_, i) => callVoice(members, i));
  expect(new Set(slots).size).toBe(8);
  const reversed = [...members].reverse();
  expect(reversed.map((_, i) => callVoice(reversed, i))).toEqual([...slots].reverse());
});
