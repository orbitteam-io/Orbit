import { Button, Dialog, DialogBody, DialogFooter, Icon } from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { storage } from "@/lib/storage";
import { useToast } from "@/lib/toast";
import { readSquads, type Squad, saveSquad } from "@/lib/workspace-ux";
import { useOrg } from "./org-context";
import { WorkspaceLaunch } from "./WorkspaceLaunch";
import "./workspace-tools.css";

export function useSquads(key: string) {
  const { i18n } = useTranslation();
  const pt = i18n.language.startsWith("pt");
  const toast = useToast();
  const [state, set] = useState(() => ({ key, groups: readSquads(storage.get(key)), edit: null as Squad | null }));
  if (state.key !== key) set({ key, groups: readSquads(storage.get(key)), edit: null });
  const commit = (groups: Squad[]) => {
    const value = JSON.stringify(groups);
    storage.set(key, value);
    if (storage.get(key) !== value) {
      toast.show(pt ? "Não foi possível salvar neste dispositivo." : "Could not save on this device.", "error");
      return;
    }
    set({ key, groups, edit: null });
  };
  return {
    groups: state.groups,
    edit: state.edit,
    pt,
    start: (edit?: Squad) => set({ ...state, edit: edit ?? { id: crypto.randomUUID(), name: "", ids: [] } }),
    save: (next: Squad) => commit(saveSquad(state.groups, next)),
    remove: (id: string) => commit(state.groups.filter((g) => g.id !== id)),
    close: () => set({ ...state, edit: null }),
  };
}

type Controls = ReturnType<typeof useSquads>;
type WorkspaceShortcut = "dashboards" | "routines";

export function WorkspaceTools({
  squads,
  rail,
  shortcuts = [],
}: {
  squads: Controls;
  rail: boolean;
  /** Work surfaces kept visible until the person pins them in the customizable tool list. */
  shortcuts?: readonly WorkspaceShortcut[];
}) {
  const { org } = useOrg();
  const { t } = useTranslation();
  const market = squads.pt ? "Mercado de agentes" : "Agent marketplace";
  const shop = squads.pt ? "Loja de apps" : "App store";
  const providers = t("settings.section.usage");
  const folder = squads.pt ? "Organizar agentes" : "Organize agents";
  return (
    <div className="ox-tools" data-mini={rail}>
      <WorkspaceLaunch rail={rail} />
      {shortcuts.map((shortcut) => (
        <Link
          key={shortcut}
          to={shortcut === "dashboards" ? "/org/$orgId/dashboards" : "/org/$orgId/routines"}
          className="ox-work"
          params={{ orgId: org.id }}
          title={t(`shell.${shortcut}`)}
          aria-label={t(`shell.${shortcut}`)}
        >
          <Icon name={shortcut === "dashboards" ? "chart" : "routines"} size={16} />
          {!rail && <span>{t(`shell.${shortcut}`)}</span>}
        </Link>
      ))}
      {shortcuts.length > 0 && <span className="ox-tools__divide" aria-hidden="true" />}
      <Link
        to="/org/$orgId/marketplace"
        className="ox-market"
        params={{ orgId: org.id }}
        title={market}
        aria-label={market}
      >
        <Icon name="sparkle" size={16} />
        {!rail && <span>{market}</span>}
      </Link>
      <Link to="/org/$orgId/connectors" params={{ orgId: org.id }} title={shop} aria-label={shop}>
        <Icon name="plug" size={16} />
        {!rail && <span>{shop}</span>}
      </Link>
      <Link
        to="/org/$orgId/settings/$section"
        params={{ orgId: org.id, section: "usage" }}
        title={providers}
        aria-label={providers}
      >
        <Icon name="layers" size={16} />
        {!rail && <span>{providers}</span>}
      </Link>
      <button type="button" onClick={() => squads.start()} title={folder} aria-label={folder}>
        <Icon name="grid" size={16} />
        {!rail && <span>{folder}</span>}
      </button>
    </div>
  );
}
export function SquadEditor({
  squads: s,
  agents,
  initial,
}: {
  initial: Squad;
  squads: Controls;
  agents: { id: string; name: string }[];
}) {
  const { t } = useTranslation();
  const [draft, set] = useState(initial);
  const [filter, search] = useState("");
  const pt = s.pt;
  const current = s.groups.find((g) => g.id === draft.id);
  const duplicate = s.groups.some((g) => g.id !== draft.id && g.name.toLowerCase() === draft.name.trim().toLowerCase());
  const shown = agents.filter((a) => a.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const [confirm, ask] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && s.close()}
      title={pt ? "Organizar agentes" : "Organize agents"}
      closeLabel={t("common.close")}
      width={510}
    >
      <DialogBody>
        <div className="ox-squads">
          <p>
            {pt
              ? "Agrupe por produto ou equipe neste dispositivo. Favoritos ficam no topo. Acessos e conversas continuam iguais."
              : "Group by product or team on this device. Favorites stay pinned. Access and conversations stay the same."}
          </p>
          {s.groups.length > 0 && (
            <div className="ox-switch">
              {s.groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={draft.id === g.id}
                  onClick={() => {
                    set(g);
                    ask(false);
                    search("");
                  }}
                >
                  {g.name} · {g.ids.length}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  set({ id: crypto.randomUUID(), name: "", ids: [] });
                  ask(false);
                  search("");
                }}
              >
                + {pt ? "Nova pasta" : "New folder"}
              </button>
            </div>
          )}
          <label>
            {pt ? "Nome da pasta" : "Folder name"}
            <input
              maxLength={48}
              placeholder={pt ? "Ex. Produto Atlas" : "e.g. Atlas product"}
              value={draft.name}
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
          </label>
          {duplicate && <span role="alert">{pt ? "Esse nome já existe." : "This folder name already exists."}</span>}
          <label>
            {pt ? "Agentes" : "Agents"} · {draft.ids.length}
            <input
              type="search"
              placeholder={pt ? "Buscar agente" : "Find an agent"}
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <div className="ox-options">
            {shown.map((a) => {
              const from = s.groups.find((g) => g.id !== draft.id && g.ids.includes(a.id));
              return (
                <label key={a.id}>
                  <input
                    type="checkbox"
                    checked={draft.ids.includes(a.id)}
                    onChange={(e) =>
                      set({
                        ...draft,
                        ids: e.target.checked ? [...draft.ids, a.id] : draft.ids.filter((id) => id !== a.id),
                      })
                    }
                  />
                  <span>{a.name}</span>
                  {from && (
                    <small>
                      {draft.ids.includes(a.id) ? (pt ? "Mover de " : "Move from ") : ""}
                      {from.name}
                    </small>
                  )}
                </label>
              );
            })}
            {!shown.length && <p>{pt ? "Nenhum agente encontrado." : "No agents found."}</p>}
          </div>
          {current && (
            <button type="button" className="ox-remove" onClick={() => (confirm ? s.remove(draft.id) : ask(true))}>
              {confirm
                ? pt
                  ? "Confirmar remoção da pasta e manter agentes"
                  : "Confirm removal and keep agents"
                : pt
                  ? "Remover somente a pasta"
                  : "Remove folder only"}
            </button>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button onClick={s.close}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          disabled={!draft.name.trim() || duplicate}
          onClick={() => s.save({ ...draft, name: draft.name.trim() })}
        >
          {t("common.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
