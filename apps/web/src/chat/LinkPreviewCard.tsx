import { type LinkPreview, useApi } from "@cyryx-orbit/client";
import { Button } from "@cyryx-orbit/ui";
import { previewQueryAllowed } from "@cyryx-orbit/ui/markdown";
import { useState } from "react";
import { useTranslation } from "react-i18next";

export function LinkPreviewCard({ orgId, messageId, raw }: { orgId: string; messageId: string; raw: string }) {
  const api = useApi();
  const { t } = useTranslation();
  const [state, set] = useState<"idle" | "busy" | "failed" | LinkPreview>("idle");
  if (raw.length > 1500 || !previewQueryAllowed(raw) || /[\s#\\]/.test(raw)) return null;
  const url = URL.parse(raw);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.hostname === window.location.hostname ||
    url.username ||
    url.password ||
    url.port ||
    !url.hostname.includes(".")
  )
    return null;
  const busy = state === "busy";
  const expanded = typeof state === "object";
  return (
    <div style={{ maxWidth: 420, overflowWrap: "anywhere" }}>
      <Button
        size="sm"
        variant="ghost"
        title={t("webLink.hint")}
        aria-expanded={expanded}
        disabled={busy}
        onClick={() => {
          if (expanded) {
            set("idle");
            return;
          }
          set("busy");
          void api.chat.linkPreview(orgId, messageId, raw).then(set, () => set("failed"));
        }}
      >
        {expanded
          ? t("webLink.hide")
          : busy
            ? t("webLink.loading")
            : state === "failed"
              ? t("webLink.retry")
              : t("webLink.show", { host: url.hostname })}
      </Button>
      {expanded && (
        <a
          href={url.href}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: "grid",
            gap: "var(--space-1)",
            color: "inherit",
            padding: "var(--space-2)",
            borderInlineStart: "2px solid currentColor",
          }}
        >
          <span className="small muted">
            {state.icon && <img src={state.icon} alt="" width={16} height={16} />} {state.host}
          </span>
          <strong>{state.title}</strong>
          {state.description && <span className="small">{state.description}</span>}
          {state.thumbnail && (
            <img
              src={state.thumbnail}
              alt=""
              loading="lazy"
              style={{ maxWidth: "100%", maxHeight: 210, objectFit: "contain" }}
            />
          )}
        </a>
      )}
    </div>
  );
}
