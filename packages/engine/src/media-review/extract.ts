/** The most frames one call takes. */
export const REVIEW_FRAMES_MAX = 40;
/** The longest sound one call transcribes: past it, the agent asks for the next stretch. */
export const REVIEW_AUDIO_SECONDS = 20 * 60;
/** A frame's longer side: text on screen stays readable at a few hundred tokens a frame. */
const FRAME_SIDE = 768;

const numbered = (prefix: string, ext: string) => (i: number) => `${prefix}${String(i).padStart(2, "0")}.${ext}`;
export const frameFile = numbered("f", "jpg");
export const audioFile = numbered("a", "m4a");

/** The cutting, run on the agent's computer: `$1` the file, `$2` the folder; a JPEG per moment, AAC per stretch. */
export function extractScript(frames: number[], stretches: [number, number][]): string {
  const scale = `scale='if(gt(iw,ih),min(${FRAME_SIDE},iw),-2)':'if(gt(iw,ih),-2,min(${FRAME_SIDE},ih))'`;
  const frame = (t: number, i: number) =>
    `ffmpeg -nostdin -v error -y -ss ${t.toFixed(3)} -i "$f" -frames:v 1 -vf "${scale}" -q:v 5 "$o/${frameFile(i)}"`;
  const sound = ([a, b]: [number, number], i: number) =>
    `ffmpeg -nostdin -v error -y -ss ${a.toFixed(3)} -i "$f" -t ${(b - a).toFixed(3)} -vn -ac 1 -ar 16000 -c:a aac -b:a 32k "$o/${audioFile(i)}"`;
  return ["f=$1 o=$2", 'mkdir -p "$o" || exit 1', ...frames.map(frame), ...stretches.map(sound), "exit 0"].join("\n");
}
