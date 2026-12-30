import { type CSSProperties, type ReactNode, type PointerEvent as ReactPointerEvent, useEffect, useRef } from "react";
import { Check, ExternalLink, More, Plus, X } from "./icons";
import { usePointText } from "./locale";

export type PointBot = { id: string; name: string };
export type PointLine = { id: string; role: "user" | "bot"; text: string };
export type PointReply = { state: "working" | "failed" | "idle"; streaming: string; activity?: string };

function WorkingDots() {
  return (
    <span data-point-dots="" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function Header({
  avatar,
  name,
  menuOpen,
  onMenu,
  onClose,
  onDrag,
}: {
  avatar: ReactNode;
  name: string;
  menuOpen: boolean;
  onMenu: () => void;
  onClose: () => void;
  onDrag: (dx: number, dy: number) => void;
}) {
  const t = usePointText();
  const last = useRef<{ x: number; y: number } | null>(null);
  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    last.current = { x: event.screenX, y: event.screenY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!last.current) return;
    const dx = event.screenX - last.current.x;
    const dy = event.screenY - last.current.y;
    if (!dx && !dy) return;
    last.current = { x: event.screenX, y: event.screenY };
    onDrag(dx, dy);
  };
  return (
    <div
      data-point-header=""
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => {
        last.current = null;
      }}
    >
      <button type="button" onClick={onClose} aria-label={t("Close", "Fechar")} title={t("Close", "Fechar")}>
        <X size={16} />
      </button>
      <span data-point-bot="">
        {avatar}
        <bdi dir="auto">{name}</bdi>
      </span>
      <button
        type="button"
        onClick={onMenu}
        aria-expanded={menuOpen}
        aria-label={t("More", "Mais")}
        title={t("More", "Mais")}
      >
        <More size={16} />
      </button>
    </div>
  );
}

export function PointMenu({
  disabled = false,
  bots,
  current,
  avatarOf,
  canOpen,
  onPick,
  onOpenInApp,
  onClose,
}: {
  disabled?: boolean;
  bots: readonly PointBot[];
  current: string | null;
  avatarOf: (bot: PointBot) => ReactNode;
  canOpen: boolean;
  onPick: (bot: PointBot) => void;
  onOpenInApp: () => void;
  onClose: () => void;
}) {
  const t = usePointText();
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div
      ref={menu}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
          return;
        }
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          event.key === "ArrowDown"
            ? (currentIndex + 1) % buttons.length
            : event.key === "ArrowUp"
              ? (currentIndex + buttons.length - 1) % buttons.length
              : event.key === "Home"
                ? 0
                : event.key === "End"
                  ? buttons.length - 1
                  : null;
        if (next !== null && buttons[next]) {
          event.preventDefault();
          buttons[next]?.focus();
        }
      }}
      data-point-menu=""
      role="menu"
    >
      {canOpen ? (
        <button type="button" role="menuitem" onClick={onOpenInApp}>
          <ExternalLink size={16} />
          {t("Open in Orbit", "Abrir no Orbit")}
        </button>
      ) : null}
      <div data-point-menu-label="">{t("Ask a bot", "Perguntar a um Orbi")}</div>
      {bots.map((bot) => (
        <button
          key={bot.id}
          type="button"
          disabled={disabled}
          role="menuitemradio"
          aria-checked={bot.id === current}
          onClick={() => onPick(bot)}
        >
          {avatarOf(bot)}
          <bdi dir="auto">{bot.name}</bdi>
          {bot.id === current ? <Check size={14} /> : null}
        </button>
      ))}
    </div>
  );
}

export function PointChat({
  retrying = false,
  avatar,
  name,
  lines,
  reply,
  app,
  appIcon,
  bubble,
  menu,
  menuOpen,
  chips,
  composer,
  onMenu,
  onClose,
  onDrag,
  onOpenInApp,
}: {
  retrying?: boolean;
  avatar: ReactNode;
  name: string;
  lines: readonly PointLine[];
  reply: PointReply;
  app: string | null;
  appIcon: ReactNode;
  bubble: CSSProperties | undefined;
  menu: ReactNode;
  menuOpen: boolean;
  chips: ReactNode;
  composer: ReactNode;
  onMenu: () => void;
  onClose: () => void;
  onDrag: (dx: number, dy: number) => void;
  onOpenInApp: () => void;
}) {
  const t = usePointText();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  });
  return (
    <div data-point-chat="">
      <Header avatar={avatar} name={name} menuOpen={menuOpen} onMenu={onMenu} onClose={onClose} onDrag={onDrag} />
      {menuOpen ? menu : null}
      <div data-point-lines="">
        {lines.map((line, index) =>
          line.role === "user" ? (
            <div key={line.id} data-point-row="user">
              {index === 0 && app ? appIcon : null}
              <div data-point-line="user" style={bubble}>
                {line.text}
              </div>
            </div>
          ) : (
            <div key={line.id} data-point-line="bot">
              {line.text}
            </div>
          ),
        )}
        {reply.state === "working" && reply.streaming ? <div data-point-line="streaming">{reply.streaming}</div> : null}
        {reply.state === "working" && !reply.streaming ? (
          <div data-point-working="">
            <WorkingDots />
            <span>{reply.activity ?? t("Working", "Processando")}</span>
            {app ? <span>{t(` in ${app}`, ` em ${app}`)}</span> : null}
          </div>
        ) : null}
        {reply.state === "failed" ? (
          <button type="button" data-point-failed="" onClick={onOpenInApp}>
            {t(
              retrying ? "The result was not confirmed." : "Could not answer.",
              retrying ? "O resultado não foi confirmado." : "Não foi possível responder.",
            )}
          </button>
        ) : null}
        <div ref={end} />
      </div>
      <div data-point-chat-composer="">
        <div>
          {chips}
          {composer}
        </div>
      </div>
    </div>
  );
}

export function PointAddHint({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const t = usePointText();
  return (
    <button
      type="button"
      data-point-add=""
      onClick={onToggle}
      aria-expanded={open}
      aria-label={t("Add", "Adicionar")}
      title={t("Add", "Adicionar")}
    >
      <Plus size={14} />
    </button>
  );
}
