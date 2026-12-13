/**
 * The OS picker is called only on an explicit click, from the packaged local
 * webview. A cancelled picker never falls back to a screenshot, clipboard or
 * the remote site. Stop every track immediately after the first decoded frame.
 */
export async function pickFrame(
  devices: Pick<MediaDevices, "getDisplayMedia"> = navigator.mediaDevices,
  video = document.createElement("video"),
  canvas = document.createElement("canvas"),
) {
  if (!devices?.getDisplayMedia) throw new Error("Screen picker unavailable");
  const stream = await devices.getDisplayMedia({ video: true, audio: false });
  video.muted = true;
  video.playsInline = true;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    video.srcObject = stream;
    await Promise.race([
      video.play(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Screen did not respond")), 6000);
      }),
    ]);
    if (!video.videoWidth || !video.videoHeight || video.videoWidth * video.videoHeight > 36_000_000)
      throw new Error("Resize screen");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")!.drawImage(video, 0, 0);
    return canvas;
  } catch (error) {
    canvas.width = canvas.height = 0;
    throw error;
  } finally {
    clearTimeout(timeout);
    for (const track of stream.getTracks()) track.stop();
    video.pause();
    video.srcObject = null;
  }
}
