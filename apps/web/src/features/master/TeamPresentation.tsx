import { useEffect, useRef, useState } from "react";

const MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
type Copy = { orgId: string; id: string; digest: string };

export async function confirmedBytes({ orgId, id, digest }: Copy, signal: AbortSignal) {
  if (!/^[a-zA-Z0-9-]+$/.test(orgId) || !/^[0-9a-f]{64}$/.test(digest)) throw new Error("Invalid copy");
  const response = await fetch("/api/app/organizations/" + orgId + "/master/team", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op: "download", id, digest }),
  });
  if (
    !response.ok ||
    response.headers.get("content-type") !== MIME ||
    response.headers.get("x-orbit-sha256") !== digest
  )
    throw new Error("File unavailable");
  const bytes = await response.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const fingerprint = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (fingerprint !== digest || signal.aborted) throw new Error("File mismatch");
  return bytes;
}

export function DeckDownload({ pt, ...copy }: Copy & { pt: boolean }) {
  const [state, setState] = useState<"idle" | "working" | "failed" | "verified">("idle");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function download() {
    if (state === "working") return;
    setState("working");
    const active = new AbortController();
    controller.current = active;
    try {
      const bytes = await confirmedBytes(copy, active.signal);
      if (active.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([bytes], { type: MIME }));
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = "Orbit.pptx";
        link.click();
        setState("verified");
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch {
      if (!active.signal.aborted) setState("failed");
    }
  }
  return (
    <div className="ot-flow">
      <button className="ot-primary" disabled={state === "working"} type="button" onClick={() => void download()}>
        {state === "working"
          ? pt
            ? "Verificando arquivo…"
            : "Verifying file…"
          : pt
            ? "Baixar PowerPoint editável"
            : "Download editable PowerPoint"}
      </button>
      {state === "failed" && (
        <p role="alert">
          {pt
            ? "Não foi possível verificar a cópia. Atualize a caixa de entrada e confira seu acesso."
            : "Unable to verify the copy. Refresh your inbox and check your access."}
        </p>
      )}
      {state === "verified" && (
        <small role="status">
          {pt ? "O arquivo confere com a versão aprovada." : "The file matches the approved version."}
        </small>
      )}
    </div>
  );
}

export function ReviewedSlides({ text, pt }: { text: string; pt: boolean }) {
  const slides = text.split("\n\n---\n\n");
  return (
    <div className="ot-flow">
      <strong>
        {pt ? "Texto verificado no PowerPoint" : "Verified PowerPoint text"} · {slides.length} slides
      </strong>
      <ol className="ot-slides ot-export">
        {slides.map((slide, i) => {
          const [heading, ...rest] = slide.split("\n");
          return (
            <li key={String(i) + slide}>
              <small>
                {i + 1} / {slides.length}
              </small>
              <strong>{heading}</strong>
              {rest.length > 0 && <p>{rest.join("\n")}</p>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
