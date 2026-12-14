import { type DeviceJoinRequest, useMe } from "@cyryx-orbit/client";
import { linkPhase, newComputerOf } from "@cyryx-orbit/client/lib/devices";
import { isHandheld, platformOf } from "@cyryx-orbit/client/lib/machines";
import { can } from "@cyryx-orbit/client/lib/permissions";
import { appPairsWith, pairLink, plainHttpServer } from "@cyryx-orbit/client/lib/server";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  GroupHeading,
  Icon,
  InfoHint,
  type OptionLinkItem,
  OptionLinks,
  PixelSpinner,
  ProviderLogo,
  Segmented,
  useNow,
} from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { HelpLink } from "@/components/HelpLink";
import { DownloadWithGuide } from "@/components/install/guide";
import { CommandBlock } from "@/components/machine-bits";
import { useOrg } from "@/components/org-context";
import { ThisMacButton, useAgentsHere } from "@/components/ThisMac";
import { inDesktopApp } from "@/lib/desktop";
import { publicOrigin } from "@/lib/public-origin";
import { AndroidFlow, IphoneFlow } from "./ConnectPhone";
import { DevicePageLinks, Joined, JoinRequestForm } from "./dialogs";
import { FlowFooter, type FlowProps } from "./flow";
import { useDesktopAppPublished } from "./parts";
import { useConnectLink, useDevices, useLinkState } from "./queries";
import { ComputerShareSwitch } from "./ShareSwitch";

export type ConnectStep = "choose" | "this" | "server" | "computer" | "link" | "android" | "iphone";
/** Which flow the dialog opens on, and the computer a phone flow starts with. */
export interface ConnectStart {
  allowChooser?: boolean;
  step: ConnectStep;
  hostId?: string | null;
}

const WIDTH: Record<ConnectStep, number> = {
  choose: 560,
  this: 560,
  server: 560,
  computer: 560,
  link: 560,
  android: 720,
  iphone: 720,
};

/**
 * "Connect a device": a chooser (this computer, another computer, a server, an Android phone, an iPhone), then each
 * flow in place. Back goes to the chooser when the dialog started there; the × and Cancel always close it.
 */
export function ConnectDialog({
  start,
  onClose,
  pageLinks = true,
  onAuthorized,
}: {
  onAuthorized?: (id: string, name?: string) => void;
  start: ConnectStart | null;
  onClose: () => void;
  /** False while the workspace is being set up: no link to a computer's page (`DevicePageLinks`). */
  pageLinks?: boolean;
}) {
  const { t } = useTranslation();
  const [step, setStep] = useState<ConnectStep>(start?.step ?? "choose");
  const [title, setTitle] = useState<ReactNode>(null);
  // Another computer whose system has no app build: its one line, on that system's tab.
  const [lineShell, setLineShell] = useState<"unix" | "windows" | undefined>(undefined);
  useEffect(() => {
    if (start) setStep(start.step);
  }, [start]);
  const fromChooser = start?.step === "choose" || start?.allowChooser;
  const back = fromChooser ? () => setStep("choose") : undefined;
  const flowProps = { onClose, onBack: back, setTitle };
  const toLine = (shell?: "unix" | "windows") => {
    setLineShell(shell);
    setStep("link");
  };
  return (
    <DevicePageLinks.Provider value={pageLinks}>
      <Dialog
        open={start !== null}
        onOpenChange={(o) => !o && onClose()}
        title={step === "choose" ? t("devices.connect") : (title ?? t("devices.connect"))}
        leading={step === "choose" ? undefined : <FlowMark step={step} />}
        closeLabel={t("common.close")}
        width={WIDTH[step]}
      >
        {start !== null &&
          (step === "choose" ? (
            <Chooser onPick={setStep} onClose={onClose} />
          ) : step === "this" ? (
            <LinkFlow
              key={step}
              kind="computer"
              viaApp
              onAuthorized={onAuthorized}
              onLine={toLine}
              onServer={() => setStep("server")}
              {...flowProps}
            />
          ) : step === "server" || step === "link" ? (
            // Its own instance per step: a line's system tab starts from where it came from.
            <LinkFlow key={step} kind={step === "server" ? "server" : "computer"} shell={lineShell} {...flowProps} />
          ) : step === "computer" ? (
            <ComputerFlow {...flowProps} onLine={toLine} />
          ) : step === "android" ? (
            <AndroidFlow {...flowProps} hostId={start.hostId ?? null} onConnectComputer={() => setStep("choose")} />
          ) : (
            <IphoneFlow {...flowProps} hostId={start.hostId ?? null} onConnectComputer={() => setStep("choose")} />
          ))}
      </Dialog>
    </DevicePageLinks.Provider>
  );
}

const systemMark = (platform: ReturnType<typeof platformOf>) => (platform === "mac" ? "apple" : platform);

function FlowMark({ step }: { step: ConnectStep }) {
  if (step === "this")
    return <ProviderLogo id={systemMark(platformOf(navigator.userAgent))} size="sm" className="dv-tile" />;
  if (step === "computer" || step === "link")
    return (
      <span className="ac-brand ac-brand--sm ac-brand--mono" aria-hidden="true">
        <Icon name="computer" size={16} />
      </span>
    );
  const id = step === "android" ? "android" : step === "iphone" ? "apple" : "linux";
  // A server's flow shows Tux; another computer's, our own computer icon.
  return <ProviderLogo id={id} size="sm" className="dv-tile" />;
}

const thisLabel = (platform: ReturnType<typeof platformOf>) =>
  platform === "mac"
    ? "devices.choose.thisMac"
    : platform === "windows"
      ? "devices.choose.thisPc"
      : "devices.choose.thisComputer";

function Chooser({ onPick, onClose }: { onPick: (step: ConnectStep) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const platform = platformOf(navigator.userAgent);
  const agentsHere = useAgentsHere();
  // `value` tells rows apart where two lead to the same step (the one line, with no app to get).
  const option = (
    step: ConnectStep,
    mark: ReactNode,
    title: string,
    line: ReactNode,
    value = step,
  ): OptionLinkItem => ({
    value,
    leading: mark,
    title,
    description: line,
    onSelect: () => onPick(step),
  });
  const thisMark = <ProviderLogo id={systemMark(platform)} size="sm" className="dv-tile" />;
  // Inside the desktop app that may host agents, one click (below). In a browser, the app on this computer through
  // a link, where the app takes one and a build of it for this computer is published; a phone's browser has no
  // computer to connect. Elsewhere (no app to get, an app that runs this server, plain http, a server on this
  // computer) only the one line.
  const published = useDesktopAppPublished();
  const thisStep: ConnectStep | null = inDesktopApp()
    ? "link"
    : isHandheld(navigator.userAgent)
      ? null
      : appPairsWith(publicOrigin()) && published.mine
        ? "this"
        : "link";
  // Another computer: the app on it, or its one line while no build of the app is published anywhere.
  const otherStep: ConnectStep = published.any ? "computer" : "link";
  return (
    <>
      <DialogBody>
        <section aria-labelledby="dv-ch-computers">
          <GroupHeading level={3} id="dv-ch-computers" title={t("devices.choose.computers")} />
          <div className="ac-optlist">
            {inDesktopApp() && agentsHere && (
              <div className="ac-optrow ac-optrow--lead dv-wide">
                <span className="ac-optrow__lead">{thisMark}</span>
                <span className="ac-optrow__text">
                  <span className="ac-optrow__title">{t(thisLabel(platform))}</span>
                  <span className="ac-optrow__desc">{t("devices.choose.thisLine")}</span>
                </span>
                <ThisMacButton orgId={org.id} canPair={can(org, "pair_computers")} />
              </div>
            )}
            <OptionLinks
              options={[
                ...(inDesktopApp() && agentsHere
                  ? []
                  : thisStep === "link" && plainHttpServer(publicOrigin())
                    ? [
                        option(
                          thisStep,
                          thisMark,
                          t(thisLabel(platform)),
                          <>
                            {t("devices.choose.httpLine")}{" "}
                            <HelpLink slug="install-on-a-server" section="reach">
                              {t("devices.choose.httpHow")}
                            </HelpLink>
                          </>,
                        ),
                      ]
                    : thisStep
                      ? [
                          option(
                            thisStep,
                            thisMark,
                            t(thisLabel(platform)),
                            t(thisStep === "this" ? "devices.choose.thisLine" : "devices.choose.serverLine"),
                          ),
                        ]
                      : []),
                option(
                  otherStep,
                  <span className="ac-brand ac-brand--sm ac-brand--mono" aria-hidden="true">
                    <Icon name="computer" size={16} />
                  </span>,
                  t("devices.choose.other"),
                  <>
                    <span className="dv-option__logos" aria-hidden="true">
                      <ProviderLogo id="apple" size="xs" />
                      <ProviderLogo id="windows" size="xs" />
                      <ProviderLogo id="linux" size="xs" />
                    </span>{" "}
                    {t(otherStep === "computer" ? "devices.choose.otherLine" : "devices.choose.serverLine")}
                  </>,
                  "computer",
                ),
                option(
                  "server",
                  <ProviderLogo id="linux" size="sm" className="dv-tile" />,
                  t("devices.choose.server"),
                  t("devices.choose.serverLine"),
                ),
              ]}
            />
          </div>
        </section>
        <section aria-labelledby="dv-ch-phones">
          <GroupHeading level={3} id="dv-ch-phones" title={t("devices.choose.phones")} />
          <OptionLinks
            options={[
              option(
                "android",
                <ProviderLogo id="android" size="sm" className="dv-tile" />,
                t("devices.choose.android"),
                t("devices.choose.androidLine"),
              ),
              option(
                "iphone",
                <ProviderLogo id="apple" size="sm" className="dv-tile" />,
                t("devices.choose.iphone"),
                t("devices.choose.iphoneLine"),
              ),
            ]}
          />
        </section>
      </DialogBody>
      <DialogFooter note={<HelpLink slug="computers">{t("devices.how")}</HelpLink>}>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
      </DialogFooter>
    </>
  );
}

/**
 * Another computer: the desktop app on it, signed in as the person, asks before it connects, and the computer shows
 * up here as theirs by itself (the devices list, refreshed by the computer events). Or one line for its terminal.
 */
function ComputerFlow({
  onClose,
  onBack,
  setTitle,
  onLine,
}: FlowProps & { onLine: (shell?: "unix" | "windows") => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const myId = useMe().data?.user.id;
  const devices = useDevices(org.id);
  const known = useRef<Set<string> | null>(null);
  // From a list read now, not the cache: a computer that joined while nothing watched isn't the new one.
  if (!known.current && devices.data && !devices.isFetching)
    known.current = new Set(devices.data.devices.map((d) => d.id));
  const found = known.current ? newComputerOf(devices.data?.devices, known.current, myId) : undefined;
  const pageLinks = useContext(DevicePageLinks);
  useEffect(() => setTitle(t("devices.computer.title")), [setTitle, t]);
  return (
    <>
      <DialogBody>
        <ol className="machine-pair__steps apps-steps small">
          <li>
            <span className="apps-step">
              <span>{t("devices.computer.step1")}</span>
              <DownloadWithGuide primary onLine={onLine} />
            </span>
          </li>
          <li>
            <span className="apps-step">
              <span>{t("devices.computer.step2")}</span>
            </span>
          </li>
          <li>
            <span className="apps-step">
              <span>{t("devices.computer.step3", { org: org.name })}</span>
            </span>
          </li>
        </ol>
        <p className="small muted">{t("devices.computer.shows")}</p>
        {found ? (
          <p className="setup-progress setup-progress--line ac-iconline" role="status">
            <Icon name="check" size={14} />
            <span>
              {t("devices.computer.connected", { name: found.name })}
              {pageLinks && " "}
              {pageLinks && (
                <Link
                  to="/org/$orgId/settings/devices/$deviceId"
                  params={{ orgId: org.id, deviceId: found.id }}
                  className="ac-link"
                  onClick={onClose}
                >
                  {t("devices.link.openPage")}
                </Link>
              )}
            </span>
          </p>
        ) : (
          <p className="setup-progress setup-progress--line ac-iconline" role="status">
            <PixelSpinner size={14} />
            <span>{t("devices.computer.waiting")}</span>
          </p>
        )}
        {found && <ComputerShareSwitch machineId={found.id} />}
      </DialogBody>
      <FlowFooter
        onClose={onClose}
        onBack={onBack}
        note={
          <button type="button" className="ac-link ac-link--muted" onClick={() => onLine()}>
            {t("devices.computer.noApp")}
          </button>
        }
      >
        {found ? (
          <Button variant="primary" onClick={onClose}>
            {t("devices.done")}
          </Button>
        ) : undefined}
      </FlowFooter>
    </>
  );
}

/**
 * A connect link, which works once for 10 minutes: one line to paste in a computer's terminal, or (`viaApp`, this
 * computer from a browser) the desktop app here opening it, which asks the person first. Either way the computer only
 * asks to join: it shows up here, live, with its name and address, for Let it join or Deny, then as connected.
 */
function LinkFlow({
  kind,
  shell,
  viaApp = false,
  onAuthorized,
  onLine,
  onServer,
  onClose,
  onBack,
  setTitle,
}: FlowProps & {
  kind: "server" | "computer";
  shell?: "unix" | "windows";
  viaApp?: boolean;
  onAuthorized?: (id: string, name?: string) => void;
  onLine?: (shell?: "unix" | "windows") => void;
  onServer?: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const link = useConnectLink(org.id, kind, true);
  const state = useLinkState(org.id, link.data);
  const now = useNow(link.data ? 1000 : false);
  const [tab, setTab] = useState<"unix" | "windows">(
    () => shell ?? (platformOf(navigator.userAgent) === "windows" ? "windows" : "unix"),
  );
  const [joined, setJoined] = useState<{ machineId: string; name: string; request: DeviceJoinRequest } | null>(null);
  const phase = joined ? "joined" : link.data ? linkPhase(state.data, link.data.expiresAt, now) : "waiting";
  const request = state.data?.request;
  // A different tab may approve this very link. Never infer approval from an unrelated device going online.
  const approvedId = phase === "joined" && !joined && !state.isError ? state.data?.machineId : undefined;
  const handedOff = useRef(false);
  useEffect(() => {
    if (!approvedId || !onAuthorized || handedOff.current) return;
    handedOff.current = true;
    onAuthorized(approvedId, request?.name);
  }, [approvedId, onAuthorized, request?.name]);
  useEffect(() => {
    if (joined) setTitle(t("devices.link.joinedTitle", { name: joined.name }));
    else if (phase === "asking" && request) setTitle(t("devices.request.title", { name: request.name, org: org.name }));
    else if (viaApp) setTitle(t(thisLabel(platformOf(navigator.userAgent))));
    else setTitle(t(kind === "server" ? "devices.link.serverTitle" : "devices.link.computerTitle"));
  }, [joined, phase, request, kind, viaApp, org.name, setTitle, t]);

  if (joined) return <Joined joined={joined} server={kind === "server"} onClose={onClose} />;
  if (phase === "joined")
    return (
      <>
        <DialogBody>
          <p role="status" className="ac-iconline">
            <Icon name="check" />
            {t("install.kepler.linkDone")}
          </p>
          {approvedId && kind === "computer" && !onAuthorized && <ComputerShareSwitch machineId={approvedId} />}
        </DialogBody>
        <DialogFooter>
          <Button variant="primary" onClick={onClose}>
            {t("devices.done")}
          </Button>
        </DialogFooter>
      </>
    );
  if (phase === "asking" && request)
    return (
      <JoinRequestForm
        request={request}
        kind={kind}
        onJoined={(machineId, name) => {
          if (!onAuthorized) return setJoined({ machineId, name, request });
          if (handedOff.current) return;
          handedOff.current = true;
          onAuthorized(machineId, name);
        }}
        onDenied={() => void link.refetch()}
      />
    );
  const origin = publicOrigin();
  return (
    <>
      <DialogBody>
        {link.isError ? (
          <p className="setup-progress setup-progress--line ac-iconline" role="alert">
            <Icon name="alert" size={14} />
            <span>
              {t(viaApp ? "devices.thisApp.failed" : "devices.link.failed")}{" "}
              <button type="button" className="ac-link" disabled={link.isFetching} onClick={() => void link.refetch()}>
                {t("install.quick.retry")}
              </button>
            </span>
          </p>
        ) : viaApp ? (
          <OpenInApp
            href={link.data && phase === "waiting" ? pairLink(origin, link.data.code) : null}
            making={!link.data}
            onLine={onLine}
          />
        ) : (
          <ol className="machine-pair__steps apps-steps small">
            <li>
              <span className="apps-step">
                <span>{t(kind === "server" ? "devices.link.step1Server" : "devices.link.step1Computer")}</span>
                <Segmented
                  block
                  label={t("devices.link.system")}
                  value={tab}
                  onValueChange={setTab}
                  options={[
                    { value: "unix", label: t("devices.link.unix") },
                    { value: "windows", label: t("devices.link.windows") },
                  ]}
                />
                <span className="ac-field">
                  {link.data ? (
                    <CommandBlock
                      labelled
                      command={tab === "windows" ? link.data.commands.windows : link.data.commands.unix}
                    />
                  ) : (
                    <span className="machine-command dv-cmd" aria-busy="true">
                      <PixelSpinner size={14} label={t("devices.link.making")} />
                    </span>
                  )}
                  <span className="ac-field__example">
                    <span className="ac-hintline">
                      <span>{t("devices.link.once")}</span>
                      <InfoHint name={t("common.about", { label: t("devices.link.once") })}>
                        {t("devices.link.onceHint")}
                      </InfoHint>
                    </span>
                  </span>
                </span>
              </span>
            </li>
            <li>
              <span className="apps-step">
                <span>{t("devices.link.step2")}</span>
              </span>
            </li>
            <li>
              <span className="apps-step">
                <span>{t("devices.link.step3")}</span>
              </span>
            </li>
          </ol>
        )}
        {link.data && phase === "waiting" && state.isError && (
          <p className="setup-progress setup-progress--line ac-iconline" role="alert">
            <Icon name="alert" size={14} />
            <span>
              {t("install.kepler.linkFailed")}{" "}
              <button
                type="button"
                className="ac-link"
                disabled={state.isFetching}
                onClick={() => void state.refetch()}
              >
                {t("install.kepler.refresh")}
              </button>
            </span>
          </p>
        )}
        {link.data && phase === "waiting" && !state.isError && (
          <p className="setup-progress setup-progress--line ac-iconline" role="status">
            <PixelSpinner size={14} />
            <span>
              {t(
                viaApp
                  ? "devices.thisApp.waiting"
                  : kind === "server"
                    ? "devices.link.waitingServer"
                    : "devices.link.waitingComputer",
              )}
            </span>
          </p>
        )}
        {(phase === "expired" || phase === "denied") && (
          <p className="setup-progress setup-progress--line ac-iconline" role="status">
            <Icon name="clock" size={14} />
            <span>
              {t(
                phase === "denied"
                  ? "devices.link.denied"
                  : viaApp
                    ? "devices.thisApp.expired"
                    : "devices.link.expired",
              )}{" "}
              <button type="button" className="ac-link" onClick={() => void link.refetch()}>
                {t(viaApp ? "devices.thisApp.again" : "devices.link.again")}
              </button>
            </span>
          </p>
        )}
      </DialogBody>
      <FlowFooter
        onClose={onClose}
        onBack={onBack}
        note={
          viaApp ? (
            <button type="button" className="ac-link ac-link--muted" onClick={onServer}>
              {t("devices.thisApp.server")}
            </button>
          ) : link.data ? (
            <a
              className="ac-link ac-link--muted"
              href={`${origin}/i/${link.data.code}${tab === "windows" ? "/ps" : ""}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("devices.link.readScript")}
            </a>
          ) : undefined
        }
      />
    </>
  );
}

/**
 * "Open the Orbit app": the link to the app on this computer (`href`; null while the link is made, or once it
 * ended), offered for as long as the dialog waits, since the person may install the app first. The browser asks
 * before it opens an app, so the words say what to choose.
 */
function OpenInApp({
  href,
  making,
  onLine,
}: {
  href: string | null;
  making: boolean;
  onLine?: (shell?: "unix" | "windows") => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <div className="dv-app">
        <p>{t("devices.thisApp.text")}</p>
        {href ? (
          <Button asChild size="lg" variant="primary" block>
            <a href={href}>{t("devices.thisApp.open")}</a>
          </Button>
        ) : (
          <Button size="lg" variant="primary" block loading={making} disabled>
            {t("devices.thisApp.open")}
          </Button>
        )}
        <p className="small muted">{t("devices.thisApp.browserAsks")}</p>
      </div>
      <section className="dv-app dv-app--get" aria-labelledby="dv-app-get">
        <GroupHeading level={3} id="dv-app-get" title={t("devices.thisApp.noApp")} />
        <DownloadWithGuide pair onLine={onLine} />
        <p className="small muted">{t("devices.thisApp.afterInstall")}</p>
        <p className="small muted">
          <button type="button" className="ac-link" onClick={() => onLine?.()}>
            {t("devices.computer.orLine")}
          </button>
        </p>
      </section>
    </>
  );
}
