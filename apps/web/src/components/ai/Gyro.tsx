import type { AiRouting, Credential, GyroKey } from "@cyryx-orbit/client";
import {
  useAiStatus,
  useCheckGyroKey,
  useCredentials,
  useGyroKey,
  useModelLabel,
  useRemoveGyroKey,
  useSaveGyroKey,
} from "@cyryx-orbit/client";
import { errorCode, errorText } from "@cyryx-orbit/client/lib/errors";
import { formatDecimal, formatUsd } from "@cyryx-orbit/client/lib/format";
import { can } from "@cyryx-orbit/client/lib/permissions";
import { keyLooksValid } from "@cyryx-orbit/client/lib/providers";
import { routingLineOf } from "@cyryx-orbit/client/lib/routing";
import {
  Button,
  Card,
  CardHeader,
  Chip,
  type ChipTone,
  codeAndBold,
  Dialog,
  DialogFooter,
  Icon,
  type IconName,
  InfoHint,
  Input,
  List,
  Locked,
  OptionList,
  ProviderLogo,
  SettingNote,
} from "@cyryx-orbit/ui";
import { useRouterState } from "@tanstack/react-router";
import { Fragment, type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { HelpLink } from "@/components/HelpLink";
import { useOrg } from "@/components/org-context";
import { OpenPage, Step, StepTitle } from "./AddAccountFlow";

/*
 * Who picks the agents for a message nobody mentioned (ADR 0074), and Gyro on a self-hosted server (ADR 0073):
 * Settings › AI accounts says who picks now, and the installation's owner sets up Gyro's key under it, paid at
 * TypeSafe or through OpenRouter (§9). The setup asks for the same key once, with the same steps.
 */

/** TypeSafe's console: where an account is made and credit is added, and where its keys are made. */
const TYPESAFE_CONSOLE = "https://console.typesafe.ai";
const TYPESAFE_KEYS = `${TYPESAFE_CONSOLE}/keys`;
/** OpenRouter's pages for Gyro through it: where its keys are made, and where credit is added. */
const OPENROUTER_KEYS = "https://openrouter.ai/keys";
const OPENROUTER_CREDITS = "https://openrouter.ai/settings/credits";

/** Where Gyro is called and paid: TypeSafe itself, or OpenRouter with an OpenRouter key. */
type GyroVia = NonNullable<GyroKey["via"]>;
/** What Gyro costs (US$): per million tokens it reads, and about one pick of who answers. */
const GYRO_PRICE = 0.042;
const GYRO_CALL = 0.0001;
/** Save is on from this length: TypeSafe publishes no format for its keys, and the server checks each with it. */
export const GYRO_KEY_MIN = 8;

/**
 * Why Gyro helps: three reasons, each a quiet icon, the reason in bold and a few words. Where the server's router is off
 * (`routing` "off"), nothing picks who answers, so that reason is left out.
 */
export function GyroWhy({ routing }: { routing?: AiRouting["by"] }) {
  const { t } = useTranslation();
  const reasons: [IconName, "route" | "memory" | "screen"][] = [
    ["agent", "route"],
    ["bulb", "memory"],
    ["eye", "screen"],
  ];
  return (
    <ul className="gyro-why">
      {reasons
        .filter(([, why]) => why !== "route" || routing !== "off")
        .map(([icon, why]) => (
          <li key={why} className="ac-iconline">
            <Icon name={icon} size={16} />
            <span>
              <b>{t(`gyro.why.${why}`)}</b> <span className="muted">{t(`gyro.why.${why}Text`)}</span>
            </span>
          </li>
        ))}
    </ul>
  );
}

/**
 * The steps to Gyro's key: a TypeSafe account with credit, a key, and the key pasted here. `replace` leaves the first
 * out (an account exists). Through OpenRouter (`via`): a key made there, and the key pasted here. `onSave` and
 * `onCancel` give the field its own buttons (Settings); the setup's big button saves instead.
 */
export function GyroSteps({
  via = "typesafe",
  replace,
  value,
  onChange,
  error,
  saved,
  onSave,
  saving,
  onCancel,
  focus,
}: {
  via?: GyroVia;
  replace?: boolean;
  value: string;
  onChange: (value: string) => void;
  /** Under the field, in place of where the key is kept: why it wasn't saved. */
  error?: string | null;
  /** Saved, with a line to say so (a key whose account has no credit yet). */
  saved?: string | null;
  onSave?: () => void;
  saving?: boolean;
  onCancel?: () => void;
  /** Whether the field takes the focus when it appears; by default where it has its own Cancel (Settings). */
  focus?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const field = `${id}-key`;
  const below = `${id}-below`;
  const key = value.trim();
  // The way on is the first button until a key is typed.
  const first = key === "";
  const openRouter = via === "openrouter";
  const n = replace || openRouter ? 0 : 1;
  const price = {
    price: formatDecimal(i18n.language, GYRO_PRICE),
    call: formatDecimal(i18n.language, GYRO_CALL),
  };
  return (
    <div className="agp-addacct gyro-steps">
      {openRouter && (
        <Step
          n={1}
          side={
            <OpenPage href={OPENROUTER_KEYS} primary={first}>
              {t("gyro.openRouter.open")}
            </OpenPage>
          }
        >
          <StepTitle title={t("gyro.openRouter.create")} hint={t("gyro.openRouter.createHint", price)} />
        </Step>
      )}
      {!replace && !openRouter && (
        <Step
          n={1}
          side={
            <OpenPage href={TYPESAFE_CONSOLE} primary={first}>
              {t("gyro.steps.openSite")}
            </OpenPage>
          }
        >
          <StepTitle title={t("gyro.steps.account")} hint={t("gyro.steps.accountHint", price)} />
        </Step>
      )}
      {!openRouter && (
        <Step
          n={n + 1}
          side={
            <OpenPage href={TYPESAFE_KEYS} primary={replace && first}>
              {t("gyro.steps.openKeys")}
            </OpenPage>
          }
        >
          <StepTitle title={t("gyro.steps.key")} />
        </Step>
      )}
      <Step n={n + 2}>
        <StepTitle title={t("gyro.steps.paste")} htmlFor={field} />
        <span className="agp-addacct__paste">
          <Locked when={Boolean(saving)}>
            <Input
              id={field}
              type="password"
              value={value}
              autoComplete="off"
              spellCheck={false}
              placeholder={t(openRouter ? "gyro.openRouter.placeholder" : "gyro.steps.placeholder")}
              // Settings opens the steps in place of the button pressed: the field takes the focus.
              autoFocus={focus ?? Boolean(onCancel)}
              invalid={Boolean(error)}
              aria-describedby={below}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || !onSave) return;
                e.preventDefault();
                if (key.length >= GYRO_KEY_MIN && !saving) onSave();
              }}
            />
          </Locked>
          {onSave && (
            <Button variant="primary" disabled={key.length < GYRO_KEY_MIN} loading={saving} onClick={onSave}>
              {t("settings.saveKey")}
            </Button>
          )}
          {onCancel && (
            <Button variant="ghost" onClick={onCancel}>
              {t("common.cancel")}
            </Button>
          )}
        </span>
        <p id={below} className={error ? "gyro-steps__below ac-field__error" : "gyro-steps__below ac-field__example"}>
          {error ?? t("gyro.steps.sealed")}
        </p>
        {saved && (
          <SettingNote icon="check" live>
            {saved}
          </SettingNote>
        )}
      </Step>
    </div>
  );
}

/**
 * Settings › AI accounts, after Provider keys: who picks the agents for a message nobody mentioned, for admins, and
 * under it Gyro's key for the installation's owner on a self-hosted server (the API answers null to everyone else).
 */
export function WhoPicksSection() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const admin = can(org, "manage_credentials");
  const gyro = useGyroKey();
  // The server's owner gets Gyro's card where they aren't an admin too, and its reasons follow who picks.
  const status = useAiStatus(org.id, admin || Boolean(gyro.data));
  const modelLabel = useModelLabel();
  const line = admin ? routingLineOf(status.data, modelLabel) : null;
  if (!line && !gyro.data) return null;
  return (
    <Card aria-labelledby="sec-routing" className="who-card">
      <CardHeader
        id="sec-routing"
        icon="agent"
        title={t("routing.title")}
        action={<HelpLink slug="who-answers">{t("routing.how")}</HelpLink>}
      />
      {line && <p className="who-line">{t(line.key, line.params)}</p>}
      {line && status.data?.reflection === false && <p className="who-line">{t("routing.reflectionOff")}</p>}
      {gyro.data && <GyroCard routing={status.data?.routing?.by} />}
    </Card>
  );
}

const CHIP: Record<
  GyroKey["state"],
  { icon?: IconName; tone?: ChipTone; word: "off" | "on" | "invalid" | "no_credit" }
> = {
  off: { word: "off" },
  ok: { icon: "check", tone: "done", word: "on" },
  invalid: { icon: "alert", tone: "waiting", word: "invalid" },
  no_credit: { icon: "alert", tone: "waiting", word: "no_credit" },
};

/**
 * Gyro's key: why it helps and the steps while there's none; the key's last 4, this month's use and its state once set.
 * Setting it up (or replacing it) asks where Gyro is paid: TypeSafe, or OpenRouter, where an OpenRouter key the
 * workspace already has turns it on with one press.
 */
function GyroCard({ routing }: { routing?: AiRouting["by"] }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  // Read here rather than handed down: a save or a removal shows its key at once, so focus lands on what stays.
  const view = useGyroKey().data;
  const save = useSaveGyroKey();
  const check = useCheckGyroKey();
  const remove = useRemoveGyroKey();
  // The workspace's own OpenRouter key, for whoever may manage its keys: handed to Gyro without pasting it again.
  const admin = can(org, "manage_credentials");
  const credentials = useCredentials(org.id, admin);
  const workspaceKey: Credential | undefined = admin
    ? credentials.data?.find((c) => c.provider === "openrouter" && !c.revokedAt && !c.endpoint)
    : undefined;
  const [steps, setSteps] = useState<null | "set" | "replace">(null);
  const [via, setVia] = useState<GyroVia>("openrouter");
  // With the workspace's OpenRouter key on offer: another one pasted instead.
  const [paste, setPaste] = useState(false);
  // What opened last takes the focus (its field, or Turn on Gyro); moving between the rows with the arrows keeps it there.
  const [focusIn, setFocusIn] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const box = useRef<HTMLElement>(null);
  // The steps open in place of the button pressed and close into the card as it is now: focus goes back to its way in
  // ("Configurar o Gyro", "Trocar a chave"), or to the card, never to the page.
  const opener = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    (opener.current ?? box.current)?.focus();
  });
  const hash = useRouterState({ select: (s) => s.location.hash });
  // `?open=gyro` (the desktop app's row) lands here: brought into view and focused.
  useEffect(() => {
    if (hash !== "gyro") return;
    box.current?.scrollIntoView?.({ block: "start" });
    box.current?.focus({ preventScroll: true });
  }, [hash]);
  if (!view) return null;
  const env = view.source === "env";
  const chip = CHIP[view.state];
  const openRouter = view.via === "openrouter";
  // The workspace's key is offered unless it is the one being replaced (one refused, say).
  const offered = steps === "replace" && workspaceKey?.keyHint === view.hint ? undefined : workspaceKey;
  const open = (kind: "set" | "replace") => {
    // Replacing keeps where it is paid; a first key starts on OpenRouter, the key that also serves the agents.
    setVia(kind === "replace" ? (view.via ?? "openrouter") : "openrouter");
    setPaste(false);
    setError(null);
    setFocusIn(true);
    setSteps(kind);
  };
  const close = () => {
    setSteps(null);
    setDraft("");
    setError(null);
    setPaste(false);
    refocus.current = true;
  };
  // A refused key in the words of whoever refused it: an OpenRouter key goes to OpenRouter, whichever row it was in.
  const failed = (openRouterKey: boolean) => (e: unknown) =>
    setError(errorCode(e) === "gyro_key_invalid" && openRouterKey ? t("gyro.openRouter.invalid") : errorText(t, e));
  const submit = () => {
    const key = draft.trim();
    if (via === "openrouter" && !keyLooksValid("openrouter", key)) {
      setError(t("gyro.openRouter.shape"));
      return;
    }
    save.mutate(key, { onSuccess: close, onError: failed(key.startsWith("sk-or-")) });
  };
  const turnOn = (credential: Credential) =>
    save.mutate({ orgId: org.id, credentialId: credential.id }, { onSuccess: close, onError: failed(true) });
  const stepsOf = (replace: boolean, shown: GyroVia) => (
    <GyroSteps
      via={shown}
      replace={replace}
      value={draft}
      onChange={(v) => {
        setDraft(v);
        setError(null);
      }}
      error={error}
      onSave={submit}
      saving={save.isPending}
      onCancel={close}
      focus={focusIn}
    />
  );
  const ready = (credential: Credential) => (
    <div className="gyro-ready">
      <span className="gyro-ready__key">
        <span className="ai-accounts__name">{t("gyro.openRouter.keyName")}</span>
        <span className="small muted">
          <span className="gyro__fact">{t("settings.keyEndsIn", { hint: credential.keyHint })}</span>
          {" · "}
          <span className="gyro__fact">{t("gyro.openRouter.same")}</span>
        </span>
      </span>
      <SettingNote icon="info">{t("gyro.openRouter.forAll")}</SettingNote>
      {error && (
        <p className="gyro-steps__below ac-field__error" role="alert">
          {error}
        </p>
      )}
      <span className="ac-acts">
        <Button
          size="sm"
          variant="primary"
          autoFocus={focusIn}
          loading={save.isPending}
          disabled={save.isPending}
          onClick={() => turnOn(credential)}
        >
          {t("gyro.openRouter.turnOn")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setPaste(true);
            setError(null);
            setFocusIn(true);
          }}
        >
          {t("gyro.openRouter.otherKey")}
        </Button>
        <Button size="sm" variant="ghost" onClick={close}>
          {t("common.cancel")}
        </Button>
      </span>
    </div>
  );
  // Where Gyro is paid, each with its own way to a key; `replace` keeps TypeSafe's account step out.
  const chooser = (replace: boolean) => (
    <OptionList
      attached
      aria-label={t("gyro.via.label")}
      value={via}
      onValueChange={(v) => {
        setVia(v);
        setPaste(false);
        setError(null);
        setFocusIn(false);
      }}
      options={[
        {
          value: "openrouter",
          leading: <ProviderLogo id="openrouter" size="sm" />,
          title: t("gyro.via.openrouter"),
          tag: offered ? t("gyro.via.connected") : undefined,
          description: t("gyro.via.openrouterText"),
          children: offered && !paste ? ready(offered) : stepsOf(replace, "openrouter"),
        },
        {
          value: "typesafe",
          leading: <ProviderLogo id="gyro" size="sm" />,
          title: t("gyro.via.typesafe"),
          description: t("gyro.via.typesafeText"),
          // Coming from OpenRouter, a TypeSafe account may not exist yet: its first step stays.
          children: stepsOf(replace && view.via === "typesafe", "typesafe"),
        },
      ]}
    />
  );
  const site =
    view.state === "invalid" ? (
      <OpenPage href={openRouter ? OPENROUTER_KEYS : TYPESAFE_KEYS}>
        {t(openRouter ? "gyro.openRouter.open" : "gyro.steps.openKeys")}
      </OpenPage>
    ) : view.state === "no_credit" ? (
      <OpenPage href={openRouter ? OPENROUTER_CREDITS : TYPESAFE_CONSOLE}>
        {t(openRouter ? "gyro.openRouter.open" : "gyro.steps.openSite")}
      </OpenPage>
    ) : null;
  const ghost = (
    label: string,
    onClick: () => void,
    extra?: { danger?: boolean; loading?: boolean; ref?: Ref<HTMLButtonElement> },
  ) => (
    <Button
      ref={extra?.ref}
      size="sm"
      variant="ghost"
      className={extra?.danger ? "ac-btn--danger" : undefined}
      loading={extra?.loading}
      disabled={extra?.loading}
      onClick={onClick}
    >
      {label}
    </Button>
  );
  // What the owner can do: only the console where the key comes from `.env`.
  const actions: ReactNode = env ? (
    site
  ) : view.state === "invalid" ? (
    <>
      {site}
      {ghost(t("settings.rotate"), () => open("replace"), { ref: opener })}
    </>
  ) : view.state === "no_credit" ? (
    <>
      {site}
      {ghost(t("gyro.checkAgain"), () => check.mutate(), { loading: check.isPending })}
    </>
  ) : (
    <>
      {ghost(t("settings.rotate"), () => open("replace"), { ref: opener })}
      {ghost(t("settings.remove"), () => setRemoving(true), { danger: true })}
    </>
  );
  const note = env
    ? view.state === "invalid"
      ? t(openRouter ? "gyro.openRouter.line.envInvalid" : "gyro.line.envInvalid")
      : t("gyro.line.env")
    : view.state === "invalid" || view.state === "no_credit"
      ? t(openRouter ? `gyro.openRouter.line.${view.state}` : `gyro.line.${view.state}`)
      : null;
  const facts = [
    view.hint && t("settings.keyEndsIn", { hint: view.hint }),
    view.month.decisions > 0 &&
      t("gyro.month", { count: view.month.decisions, cost: formatUsd(i18n.language, view.month.costUsd) }),
  ].filter(Boolean);

  return (
    <section id="gyro" ref={box} tabIndex={-1} className="gyro" aria-labelledby="gyro-title">
      <List>
        <div className="ac-list__row gyro__head ac-mediarow ac-mediarow--row">
          <span className="ac-mediarow__face">
            <ProviderLogo id="gyro" size="sm" />
          </span>
          <span className="ac-mediarow__head">
            <span className="ac-hintline">
              <h3 id="gyro-title" className="gyro__title">
                {t("gyro.title")}
              </h3>
              <InfoHint name={t("common.about", { label: t("gyro.title") })}>{t("gyro.about")}</InfoHint>
            </span>
          </span>
          <span className="ac-mediarow__end">
            <Chip className="gyro__state" icon={chip.icon} tone={chip.tone}>
              {t(`gyro.state.${chip.word}`)}
            </Chip>
          </span>
          <span className="ac-mediarow__body small muted">{t("gyro.lead")}</span>
        </div>
        {view.source === null ? (
          <div className="ac-list__row gyro__body">
            <GyroWhy routing={routing} />
            {steps ? (
              chooser(false)
            ) : (
              <Button ref={opener} size="sm" variant="primary" onClick={() => open("set")}>
                {t("gyro.setUp")}
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="ac-list__row gyro__key">
              <span className="list-col">
                <span className="ai-accounts__name">{t(openRouter ? "gyro.openRouter.keyName" : "gyro.keyName")}</span>
                <span className="small muted">
                  {facts.map((fact, i) => (
                    <Fragment key={String(fact)}>
                      {i > 0 && " · "}
                      <span className="gyro__fact">{fact}</span>
                    </Fragment>
                  ))}
                </span>
                {note && <SettingNote icon={view.state === "ok" ? "info" : "alert"}>{codeAndBold(note)}</SettingNote>}
              </span>
              {actions && <span className="ac-acts ac-captail">{actions}</span>}
            </div>
            {steps === "replace" && <div className="ac-list__row gyro__body">{chooser(true)}</div>}
          </>
        )}
      </List>
      <p className="gyro__foot">
        <HelpLink slug="gyro">{t("gyro.how")}</HelpLink>
      </p>
      <Dialog
        open={removing}
        onOpenChange={setRemoving}
        title={t("gyro.remove.title")}
        description={t("gyro.remove.text")}
        closeLabel={t("common.close")}
        width={440}
      >
        <DialogFooter>
          <Button onClick={() => setRemoving(false)}>{t("common.cancel")}</Button>
          <Button
            variant="danger"
            disabled={remove.isPending}
            loading={remove.isPending}
            onClick={() =>
              remove.mutate(undefined, {
                onSuccess: () => {
                  setRemoving(false);
                  close();
                },
              })
            }
          >
            {t("settings.remove")}
          </Button>
        </DialogFooter>
      </Dialog>
    </section>
  );
}
