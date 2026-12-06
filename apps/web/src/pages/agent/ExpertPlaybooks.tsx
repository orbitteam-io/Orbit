import type { AgentPlaybooks, PlaybookChoice } from "@cyryx-orbit/client";
import { useGivePlaybooks } from "@cyryx-orbit/client";
import { Button, Checkbox, Dialog, DialogFooter, DialogSearchList, GroupHeading, Locked } from "@cyryx-orbit/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/lib/toast";

/** What the server gives in one go (`MAX_PLAYBOOKS_AT_ONCE`). */
const MAX_AT_ONCE = 10;

/** The library's fields in the order the dialog lists them, the generalist's last. */
const FIELDS = ["marketing", "sales", "finance", "customers", "product", "operations", "people", "personal", "general"];

/** "A, B and C" in the reader's language. */
function listOf(lang: string, words: string[]) {
  try {
    return new Intl.ListFormat(lang, { type: "conjunction" }).format(words);
  } catch {
    return words.join(", ");
  }
}

/** Gives the playbooks and says so in a toast; the agent's skills list comes back with them on. */
function useGive(orgId: string, agentId: string, name: string, library: readonly PlaybookChoice[]) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const give = useGivePlaybooks(orgId, agentId);
  const titleOf = (id: string) => library.find((p) => p.id === id)?.title ?? id;
  const run = (ids: string[], after?: () => void) =>
    give.mutate(ids, {
      onSuccess: () => {
        toast.show(
          t("skills.agentTab.expert.done", {
            name,
            count: ids.length,
            list: listOf(i18n.language, ids.map(titleOf)),
          }),
          "success",
        );
        after?.();
      },
      onError: () => toast.show(t("skills.agentTab.expert.failed"), "error"),
    });
  return { run, busy: give.isPending };
}

/**
 * "Make expert" (ADR 0275 addendum of 2026-12-04): for an agent without playbooks, the ones its role calls for in one
 * click, or "Choose playbooks" for any of the library. Shown in its Skills card, over its list or in its empty state.
 */
export function ExpertOffer({
  orgId,
  agentId,
  name,
  playbooks,
  empty,
}: {
  orgId: string;
  agentId: string;
  name: string;
  playbooks: AgentPlaybooks;
  /** In the empty state: the words and buttons only, the empty state draws the rest. */
  empty?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [choosing, setChoosing] = useState(false);
  const { run, busy } = useGive(orgId, agentId, name, playbooks.library);
  const titles = playbooks.suggested.map((id) => playbooks.library.find((p) => p.id === id)?.title ?? id);
  const actions = (
    <span className="ac-acts sk-expert__acts">
      <Button variant="primary" icon="sparkle" loading={busy} onClick={() => run(playbooks.suggested)}>
        {t("skills.agentTab.expert.make")}
      </Button>
      <Button disabled={busy} onClick={() => setChoosing(true)}>
        {t("skills.agentTab.expert.choose")}
      </Button>
    </span>
  );
  const dialog = choosing && (
    <PlaybooksDialog
      orgId={orgId}
      agentId={agentId}
      name={name}
      playbooks={playbooks}
      onClose={() => setChoosing(false)}
    />
  );
  if (empty)
    return (
      <>
        {actions}
        {dialog}
      </>
    );
  return (
    <div className="sk-expert">
      <span className="sk-expert__text">
        <b>{t("skills.agentTab.expert.title", { name })}</b>
        <small>{t("skills.agentTab.expert.line", { name, list: listOf(i18n.language, titles) })}</small>
      </span>
      {actions}
      {dialog}
    </div>
  );
}

/** "Playbooks" in the card's head, once the agent has some: the dialog to add others. */
export function PlaybooksButton(props: { orgId: string; agentId: string; name: string; playbooks: AgentPlaybooks }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" icon="sparkle" onClick={() => setOpen(true)}>
        {t("skills.agentTab.expert.more")}
      </Button>
      {open && <PlaybooksDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * The library by field, to pick for one agent: its role's first and checked when it has none yet, the ones it has
 * shown checked and fixed (taking one away is the skill's own "…", with Undo). Giving only adds.
 */
export function PlaybooksDialog({
  orgId,
  agentId,
  name,
  playbooks,
  onClose,
}: {
  orgId: string;
  agentId: string;
  name: string;
  playbooks: AgentPlaybooks;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const has = new Set(playbooks.has);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(has.size === 0 ? playbooks.suggested : []));
  const [q, setQ] = useState("");
  const { run, busy } = useGive(orgId, agentId, name, playbooks.library);
  const query = q.trim().toLowerCase();
  const matches = (p: PlaybookChoice) =>
    !query || p.title.toLowerCase().includes(query) || p.line.toLowerCase().includes(query);
  const suggested = playbooks.suggested.flatMap((id) => playbooks.library.find((p) => p.id === id) ?? []);
  const groups = [
    { key: "suggested", title: t("skills.agentTab.expert.suggested"), items: suggested.filter(matches) },
    ...FIELDS.map((f) => ({
      key: f,
      title: t(`skills.agentTab.expert.field.${f}`, { defaultValue: f }),
      items: playbooks.library.filter((p) => p.field === f && !playbooks.suggested.includes(p.id) && matches(p)),
    })),
  ].filter((g) => g.items.length > 0);
  const chosen = [...picked].filter((id) => !has.has(id));
  // The server takes a whole field at once, at most.
  const full = chosen.length >= MAX_AT_ONCE;
  // A whole field, as a head of it would know it (Marketing's seven make a marketing lead), up to what fits at once.
  const pickAll = (items: PlaybookChoice[]) => {
    const next = new Set(picked);
    for (const p of items) {
      if (has.has(p.id) || next.has(p.id)) continue;
      if ([...next].filter((id) => !has.has(id)).length >= MAX_AT_ONCE) break;
      next.add(p.id);
    }
    setPicked(next);
  };
  const toggle = (id: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    setPicked(next);
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={t("skills.agentTab.expert.dialogTitle", { name })}
      description={t("skills.agentTab.expert.dialogSub", { name })}
      closeLabel={t("common.close")}
      className="sk-playbooks"
    >
      <Locked when={busy}>
        <DialogSearchList
          query={q}
          onQueryChange={setQ}
          searchLabel={t("skills.agentTab.expert.search")}
          searchPlaceholder={t("skills.agentTab.expert.search")}
          listLabel={t("skills.agentTab.expert.dialogTitle", { name })}
          isEmpty={groups.length === 0}
          emptyText={t("skills.agentTab.expert.noMatch", { q })}
        >
          {groups.map((g) => (
            <div key={g.key} className="sk-playbooks__group">
              <GroupHeading
                level={3}
                title={g.title}
                aside={
                  g.key !== "suggested" &&
                  g.items.some((p) => !has.has(p.id) && !picked.has(p.id)) && (
                    <Button size="sm" variant="ghost" onClick={() => pickAll(g.items)}>
                      {t("skills.agentTab.expert.pickAll")}
                    </Button>
                  )
                }
              />
              {g.items.map((p) => {
                const id = `pb-${p.id}`;
                const own = has.has(p.id);
                return (
                  <label key={p.id} htmlFor={id} className="scope-row" data-off={own || undefined}>
                    <Checkbox
                      id={id}
                      checked={own || picked.has(p.id)}
                      disabled={own || (full && !picked.has(p.id))}
                      onCheckedChange={(on) => toggle(p.id, on)}
                    />
                    <span className="scope-row__text">
                      <span>
                        {p.title}
                        {own && <span className="muted"> · {t("skills.agentTab.expert.has")}</span>}
                      </span>
                      <span className="small muted">{p.line}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          ))}
        </DialogSearchList>
      </Locked>
      <DialogFooter bar>
        <Button disabled={busy} onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button
          variant="primary"
          disabled={chosen.length === 0 || busy}
          loading={busy}
          onClick={() => run(chosen, onClose)}
        >
          {chosen.length === 0
            ? t("skills.agentTab.expert.pick")
            : t("skills.agentTab.expert.give", { count: chosen.length })}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
