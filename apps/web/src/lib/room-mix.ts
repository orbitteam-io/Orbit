// The microphone stays on the local stream so muting it leaves Orbi speech audible.
// Never feed remote participants into this bus or they will hear their own echo.
export function createRoomMix(context: AudioContext, microphone: MediaStream) {
  if (context.state !== "running") return;
  let source: MediaStreamAudioSourceNode | undefined;
  let output: MediaStreamAudioDestinationNode | undefined;
  const stop = () => {
    source?.disconnect();
    for (const track of output?.stream.getTracks() ?? []) track.stop();
  };
  try {
    source = context.createMediaStreamSource(microphone);
    output = context.createMediaStreamDestination();
    source.connect(output);
    return { output, stop };
  } catch {
    // Fall back to the original microphone track on browsers without Web Audio mixing.
    stop();
    return;
  }
}
