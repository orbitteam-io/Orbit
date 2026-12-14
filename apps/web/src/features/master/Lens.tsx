import { LensPanel } from "@cyryx-orbit/ui/lens";
import { pickFrame } from "@cyryx-orbit/ui/lens/capture";
import { handoff, save } from "./desk-export";
import "@cyryx-orbit/ui/lens.css";
import { useOrg } from "@/components/org-context";
import { readLensStream } from "./lens-stream";

const localId = String(import.meta.env.VITE_ORBIT_EXTENSION_ID ?? "");
const extension = import.meta.env.DEV && /^[a-p]{32}$/.test(localId) ? localId : "hhdlkfpjjcaohfbahcghdihbdibghioo";
type Runtime = { sendMessage(id: string, message: unknown): Promise<unknown> };

export function Lens({
  orgId,
  locale,
  onDining,
  onBrief,
  desktopExport,
}: {
  orgId: string;
  locale: string;
  desktopExport?: boolean;
  onBrief?: (text: string) => void;
  onDining?: (request: string) => void;
}) {
  const { me } = useOrg();
  const runtime = (window as Window & { chrome?: { runtime?: Runtime } }).chrome?.runtime;
  const path = "/api/app/organizations/" + encodeURIComponent(orgId) + "/lens";
  return (
    <LensPanel
      key={orgId + "/" + me.user.id}
      locale={locale}
      onBrief={onBrief}
      onDining={onDining}
      onExport={desktopExport ? (orbi, text) => save("Orbit.orbi", handoff(orbi, text), "application/json") : undefined}
      connection={{
        origin: location.origin,
        preferenceScope: [location.origin, orgId, me.user.id],
        capture:
          typeof navigator.mediaDevices?.getDisplayMedia === "function" && window.isSecureContext
            ? () => pickFrame()
            : undefined,
        async request(signal, body, delta) {
          const res = await fetch(path, {
            method: body ? "POST" : "GET",
            cache: "no-store",
            redirect: "error",
            signal,
            headers: body
              ? { "Content-Type": "application/json", Accept: delta ? "text/event-stream" : "application/json" }
              : {},
            body,
          });
          if (!res.ok) throw new Error();
          if (delta && res.body && res.headers.get("Content-Type")?.startsWith("text/event-stream"))
            return readLensStream(res.body, signal, delta);
          return res.json();
        },
        chrome: runtime?.sendMessage
          ? async (links) => {
              const result = (await runtime.sendMessage(extension, { t: "orbit.lens.take", orgId, links })) as {
                text?: unknown;
              };
              if (typeof result?.text !== "string" || !result.text.trim() || result.text.length > 8000)
                throw new Error();
              return result.text;
            }
          : undefined,
      }}
    />
  );
}
