import type { RecordingInput } from "expo-audio";

/** Device identifiers live only for this recording. A missing selection is a hard stop. */
export function recordingInputs(recorder: { getAvailableInputs(): RecordingInput[] }) {
  try {
    const list = recorder.getAvailableInputs();
    return list.filter((input, i) => input.uid && input.name && list.findIndex((d) => d.uid === input.uid) === i);
  } catch {
    return [];
  }
}

export async function prepareInput(
  recorder: {
    getAvailableInputs(): RecordingInput[];
    setInput(uid: string): void;
    getCurrentInput(): Promise<RecordingInput>;
  },
  selected: string,
) {
  const inputs = recordingInputs(recorder);
  if (selected) {
    if (!inputs.some((input) => input.uid === selected)) throw new Error("Selected input is unavailable");
    recorder.setInput(selected);
    if ((await recorder.getCurrentInput()).uid !== selected) throw new Error("Selected input did not activate");
  }
  return inputs;
}

/** A press that started in one DM cannot continue after a workspace, user, thread or app-focus change. */
export function mayRecord(scope: string, current: string, foreground: boolean, phase: string) {
  return foreground && scope === current && (phase === "hold" || phase === "locked");
}
