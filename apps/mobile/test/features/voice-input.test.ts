import { describe, expect, test } from "bun:test";
import { mayRecord, prepareInput, recordingInputs } from "../../src/features/voice/input";

const builtIn = { name: "Phone", uid: "phone", type: "builtin" };
const usb = { name: "USB", uid: "usb", type: "external" };

describe("a mobile voice recording", () => {
  test("only the foreground DM that started the take can resume it", () => {
    expect(mayRecord("me:dm", "me:dm", true, "locked")).toBe(true);
    expect(mayRecord("me:dm", "me:dm", true, "hold")).toBe(true);
    expect(mayRecord("me:dm", "me:dm", false, "locked")).toBe(false);
    expect(mayRecord("me:dm", "other:dm", true, "hold")).toBe(false);
    expect(mayRecord("me:dm", "me:dm", true, "paused")).toBe(false);
  });

  test("an input change before resuming is checked against the native route", async () => {
    let current = builtIn;
    const route = {
      getAvailableInputs: () => [builtIn, usb, usb],
      setInput: (id: string) => {
        if (id === usb.uid) current = usb;
      },
      getCurrentInput: async () => current,
    };
    expect(await prepareInput(route, "")).toEqual([builtIn, usb]);
    expect(current).toEqual(builtIn);
    await prepareInput(route, usb.uid);
    expect(current).toEqual(usb);
    await expect(prepareInput(route, "gone")).rejects.toThrow("unavailable");
    await expect(prepareInput({ ...route, getCurrentInput: async () => builtIn }, usb.uid)).rejects.toThrow("activate");
    expect(
      recordingInputs({
        getAvailableInputs() {
          throw new Error("denied");
        },
      }),
    ).toEqual([]);
  });
});
