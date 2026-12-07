/** What the probe found in a file. */
export interface MediaProbe {
  /** In seconds, or null where the container doesn't say (some WebM recordings). */
  duration: number | null;
  /** A picture track. An audio file's cover image is not one. */
  video: boolean;
  audio: boolean;
}

/**
 * The probe, run on the agent's computer: `$1` the file, `$2` and `$3` the stretch where pauses are looked for. It
 * prints `no-ffmpeg` or `no-file` alone when that is the case.
 */
export const PROBE_SCRIPT = [
  "f=$1",
  "command -v ffmpeg >/dev/null 2>&1 && command -v ffprobe >/dev/null 2>&1 || { echo no-ffmpeg; exit 0; }",
  '[ -f "$f" ] || { echo no-file; exit 0; }',
  'echo "duration=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f")"',
  'echo "video=$(ffprobe -v error -select_streams V -show_entries stream=index -of csv=p=0 "$f" | head -n 1)"',
  'echo "audio=$(ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 "$f" | head -n 1)"',
  'ffmpeg -nostdin -hide_banner -nostats -i "$f" -vn -af "atrim=start=$2:end=$3,silencedetect=n=-35dB:d=0.3" -f null - 2>&1 | grep -E "silence_(start|end)"',
  "exit 0",
].join("\n");

/** The probe's `name=value` lines as a `MediaProbe`. */
export function parseProbe(stdout: string): MediaProbe {
  const value = (name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(stdout)?.[1]?.trim() ?? "";
  const seconds = Number.parseFloat(value("duration"));
  const known = Number.isFinite(seconds) && seconds > 0;
  return { duration: known ? seconds : null, video: value("video") !== "", audio: value("audio") !== "" };
}

/** The pauses silencedetect printed, in the file's seconds. A pause still open at the end closes at `end`. */
export function parseSilences(stdout: string, end: number): [number, number][] {
  const pauses: [number, number][] = [];
  let open: number | null = null;
  for (const [, edge, at] of stdout.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    const t = Number.parseFloat(at ?? "");
    if (!Number.isFinite(t)) continue;
    if (edge === "start") open = Math.max(0, t);
    else if (open !== null) {
      pauses.push([open, t]);
      open = null;
    }
  }
  if (open !== null) pauses.push([open, end]);
  return pauses;
}
