import { expect, test } from "bun:test";
import { pickFrame } from "../src/lens/capture";

test("A denied screen picker does not attempt a different capture", async () => {
  let count = 0;
  const devices = {
    async getDisplayMedia() {
      count++;
      throw new Error("Denied");
    },
  };
  await expect(pickFrame(devices, {} as HTMLVideoElement, {} as HTMLCanvasElement)).rejects.toThrow("Denied");
  expect(count).toBe(1);
});
test("A single decoded frame closes every track immediately, even when drawing fails", async () => {
  for (const fail of [true, false]) {
    let stopped = 0;
    const stream = {
      getTracks: () => [
        {
          stop() {
            stopped++;
          },
        },
        {
          stop() {
            stopped++;
          },
        },
      ],
    } as unknown as MediaStream;
    const devices = {
      async getDisplayMedia(c?: DisplayMediaStreamOptions) {
        expect(c).toEqual({ video: true, audio: false });
        return stream;
      },
    };
    const video = {
      videoWidth: 1440,
      videoHeight: 800,
      play: async () => {},
      pause: () => {},
    } as unknown as HTMLVideoElement;
    const canvas = {
      getContext: () => ({
        drawImage: () => {
          if (fail) throw new Error("No pixels");
        },
      }),
    } as unknown as HTMLCanvasElement;
    const result = pickFrame(devices, video, canvas);
    if (fail) await expect(result).rejects.toThrow("No pixels");
    else expect((await result).width).toBe(1440);
    expect(video.srcObject).toBeNull();
    expect(stopped).toBe(2);
    if (fail) expect(canvas.width).toBe(0);
  }
});
