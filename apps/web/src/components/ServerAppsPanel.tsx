import type { ConnectorDef, ServerAppRow } from "@cyryx-orbit/client";
import { useRemoveServerApp, useSaveServerApp, useServerApps } from "@cyryx-orbit/client";
import { errorText } from "@cyryx-orbit/client/lib/errors";
import {
  publicUrlOf,
  SERVER_APP_GUIDES,
  type ServerAppGuide,
  serverAppAddress,
  serverAppReady,
} from "@cyryx-orbit/client/lib/server-apps";
import {
  Alert,
  Button,
  Card,
  CardHeader,
  Chip,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  Input,
  List,
  Locked,
} from "@cyryx-orbit/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { OpenPage, Step, StepTitle } from "@/components/ai/AddAccountFlow";
import { ConnectorIcon } from "@/components/ConnectorIcon";
import { CommandBlock } from "@/components/machine-bits";

/*
 * Settings › Connectors, for the owner of a server that isn't Orbit's own (ADR 0271; the API answers null to everyone
 * else): the services whose sign-in takes an app of this server's, each turned on here with a guide that opens the
 * vendor's page, gives the callback address to copy and takes the two values the vendor hands back. No file to edit
 * and no restart.
 */

const EMPTY = { clientId: "", clientSecret: "", configId: "" };

/** The guide for one service, in a dialog: make the app there, give it our address, paste what it gives. */
function TurnOnDialog({
  row,
  guide,
  redirectUri,
  onClose,
}: {
  row: ServerAppRow;
  guide: ServerAppGuide;
  redirectUri: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const save = useSaveServerApp();
  const [draft, setDraft] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof EMPTY) => (value: string) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setError(null);
  };
  const ready = serverAppReady(guide, draft);
  const submit = () => {
    if (!ready || save.isPending) return;
    save.mutate(
      {
        id: row.id,
        app: {
          clientId: draft.clientId.trim(),
          clientSecret: draft.clientSecret.trim(),
          ...(guide.configId ? { configId: draft.configId.trim() } : {}),
        },
      },
      { onSuccess: onClose, onError: (e) => setError(errorText(t, e)) },
    );
  };
  const name = guide.name;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(row.source ? "settings.serverApps.dialog.replace" : "settings.serverApps.dialog.title", { name })}
      closeLabel={t("common.close")}
      width={520}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <DialogBody>
          <div className="agp-addacct srv-apps__steps">
            <Step
              n={1}
              side={
                <OpenPage href={guide.url({ publicUrl: publicUrlOf(redirectUri), redirectUri })} primary={!ready}>
                  {t("settings.serverApps.step.open", { name })}
                </OpenPage>
              }
            >
              <StepTitle
                title={t(guide.keyed ? "settings.serverApps.step.key" : "settings.serverApps.step.create", { name })}
              />
              <span>{t(`settings.serverApps.hint.${guide.hint}`)}</span>
            </Step>
            <Step n={2}>
              <StepTitle
                title={t(guide.keyed ? "settings.serverApps.step.webhook" : "settings.serverApps.step.callback")}
              />
              <CommandBlock command={serverAppAddress(guide, redirectUri)} labelled />
            </Step>
            <Step n={3}>
              <StepTitle title={t("settings.serverApps.step.paste")} />
              <Locked when={save.isPending}>
                <div className="srv-apps__fields">
                  <Field label={guide.idLabel} id="srv-app-id">
                    <Input
                      type={guide.keyed ? "password" : undefined}
                      value={draft.clientId}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => set("clientId")(e.target.value)}
                    />
                  </Field>
                  <Field
                    label={
                      guide.keyed
                        ? t("settings.serverApps.field.optional", { label: guide.secretLabel })
                        : guide.secretLabel
                    }
                    id="srv-app-secret"
                    example={error ? undefined : t("settings.serverApps.sealed")}
                    error={error ?? undefined}
                  >
                    <Input
                      type="password"
                      value={draft.clientSecret}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => set("clientSecret")(e.target.value)}
                    />
                  </Field>
                  {guide.configId && (
                    <Field label={t("settings.serverApps.field.configId")} id="srv-app-config">
                      <Input
                        value={draft.configId}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(e) => set("configId")(e.target.value)}
                      />
                    </Field>
                  )}
                </div>
              </Locked>
            </Step>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={!ready} loading={save.isPending}>
            {t("settings.serverApps.turnOn")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

export function ServerAppsPanel({ defs }: { defs: readonly ConnectorDef[] }) {
  const { t } = useTranslation();
  const view = useServerApps().data;
  const remove = useRemoveServerApp();
  const [opening, setOpening] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  if (!view) return null;
  const rows = view.apps.flatMap((row) => {
    const guide = SERVER_APP_GUIDES[row.id];
    return guide ? [{ row, guide }] : [];
  });
  const open = rows.find((r) => r.row.id === opening);
  const gone = rows.find((r) => r.row.id === removing);
  return (
    <Card aria-labelledby="srv-apps" className="srv-apps">
      <CardHeader
        id="srv-apps"
        icon="plug"
        title={t("settings.serverApps.title")}
        subtitle={t("settings.serverApps.lead")}
      />
      {!view.readable && <Alert tone="neutral">{t("settings.serverApps.unreadable")}</Alert>}
      <List>
        {rows.map(({ row, guide }) => (
          <div key={row.id} className="ac-list__row srv-apps__row">
            <ConnectorIcon def={defs.find((d) => d.id === row.id) ?? null} label={guide.name} />
            <span className="list-col">
              <span className="list-title">
                <span>{guide.name}</span>
                {row.source ? (
                  <Chip icon="check" tone="done">
                    {t("settings.serverApps.state.on")}
                  </Chip>
                ) : (
                  <Chip>{t("settings.serverApps.state.off")}</Chip>
                )}
              </span>
              {guide.keyed && <span className="small muted">{t("settings.serverApps.carries")}</span>}
              {row.source === "env" && <span className="small muted">{t("settings.serverApps.env")}</span>}
              {row.source === "settings" && row.hint && (
                <span className="small muted">
                  {t(guide.keyed ? "settings.serverApps.keyEndsIn" : "settings.serverApps.endsIn", { hint: row.hint })}
                </span>
              )}
            </span>
            {row.source === null && (
              <Button size="sm" variant="primary" onClick={() => setOpening(row.id)}>
                {t("settings.serverApps.turnOn")}
              </Button>
            )}
            {row.source === "settings" && (
              <span className="ac-acts">
                <Button size="sm" variant="ghost" onClick={() => setOpening(row.id)}>
                  {t("settings.serverApps.replace")}
                </Button>
                <Button size="sm" variant="ghost" className="ac-btn--danger" onClick={() => setRemoving(row.id)}>
                  {t("settings.serverApps.turnOff")}
                </Button>
              </span>
            )}
          </div>
        ))}
      </List>
      {open && (
        <TurnOnDialog
          key={open.row.id}
          row={open.row}
          guide={open.guide}
          redirectUri={view.redirectUri}
          onClose={() => setOpening(null)}
        />
      )}
      <Dialog
        open={Boolean(gone)}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t("settings.serverApps.remove.title", { name: gone?.guide.name ?? "" })}
        description={t("settings.serverApps.remove.text")}
        closeLabel={t("common.close")}
        width={440}
      >
        <DialogFooter>
          <Button onClick={() => setRemoving(null)}>{t("common.cancel")}</Button>
          <Button
            variant="danger"
            disabled={remove.isPending}
            loading={remove.isPending}
            onClick={() => gone && remove.mutate(gone.row.id, { onSuccess: () => setRemoving(null) })}
          >
            {t("settings.serverApps.turnOff")}
          </Button>
        </DialogFooter>
      </Dialog>
    </Card>
  );
}
