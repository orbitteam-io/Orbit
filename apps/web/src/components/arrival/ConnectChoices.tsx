import { joinNames } from "@cyryx-orbit/client/lib/format";
import {
  type AiChoice,
  KEY_MARKS,
  PLAN_CHOICES,
  type PlanChoice,
  planLabel,
  planMark,
  planTiers,
} from "@cyryx-orbit/client/lib/no-ai";
import { PROVIDERS } from "@cyryx-orbit/client/lib/providers";
import { type OptionLinkItem, OptionLinks, ProviderLogo, ProviderStack } from "@cyryx-orbit/ui";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

/** The two plans most people have, on top; OpenCode's free models last, as the way in without a plan. */
const FIRST: readonly PlanChoice[] = ["claude", "chatgpt"];
const FREE: PlanChoice = "zen";
const OTHERS = PLAN_CHOICES.filter((c) => !FIRST.includes(c) && c !== FREE);
/** The other plans' row leads with three of their makers, overlapping. */
const OTHERS_SHOWN = 3;

/**
 * Which AI, as the first thing a new workspace's owner is asked (ADR 0160): one row each, in words, instead of the
 * picker's two controls. Flat rows (ADR 0264, the onboarding's look everywhere the choices show): each maker's bare
 * mark on the title's line in a column as wide as the other plans' stack of marks, no card and no chip. A pick opens
 * that plan's own steps (`PlanPanel`, `KeyPanel`), unchanged.
 */
export function ConnectChoices({
  onPick,
  dims,
  mayAddKey,
  perAgent,
  offSystem,
  detected,
}: {
  detected?: PlanChoice;
  onPick: (choice: AiChoice) => void;
  /** A plan that can't sign in now: its mark dims, and its steps say why. */
  dims: (choice: PlanChoice) => boolean;
  /** The computer's system where a plan doesn't run there (`planOffSystem`): its card says so before it is picked. */
  offSystem?: (choice: PlanChoice) => string | null;
  mayAddKey: boolean;
  /**
   * For several agents: a plan that will ask for one login per agent there ends its card saying so, quietly, before
   * it is picked (ADR 0160, addendum).
   */
  perAgent?: (choice: PlanChoice) => boolean;
}) {
  const { t } = useTranslation();
  const [others, setOthers] = useState(false);
  const card = (
    choice: AiChoice,
    leading: ReactNode,
    title: string,
    description: string,
    more: Pick<OptionLinkItem, "side"> = {},
  ): OptionLinkItem => ({ value: choice, leading, title, description, onSelect: () => onPick(choice), ...more });
  const off = (c: PlanChoice) => offSystem?.(c) ?? null;
  const plan = (c: PlanChoice) =>
    card(
      c,
      <ProviderLogo id={planMark(c)} size="xs" off={dims(c)} />,
      planLabel(t, c),
      off(c) ? t("connectAi.offSystem", { system: off(c) }) : (planTiers(t, c) ?? ""),
      // A plan that can't run there has no logins to count.
      detected === c && !off(c)
        ? { side: t("install.kepler.detected") }
        : perAgent?.(c) && !off(c)
          ? { side: t("connectAi.team.perAgent") }
          : {},
    );
  const primary = detected && detected !== FREE ? [detected, ...FIRST.filter((c) => c !== detected)] : FIRST;
  const secondary = OTHERS.filter((c) => c !== detected);
  const offOthers = secondary.filter((c) => off(c));
  const more: OptionLinkItem = {
    value: "others",
    leading: <ProviderStack ids={secondary.slice(0, OTHERS_SHOWN).map(planMark)} />,
    title: t("arrival.connect.others"),
    description: (
      <>
        {joinNames(
          secondary.map((c) => planLabel(t, c)),
          t,
        )}
        {offOthers.length > 0 && (
          <span className="ac-optrow__desc">
            {t("connectAi.offSystemSome", {
              count: offOthers.length,
              names: joinNames(
                offOthers.map((c) => planLabel(t, c)),
                t,
              ),
              system: off(offOthers[0] as PlanChoice),
            })}
          </span>
        )}
      </>
    ),
    end: "chevronDown",
    button: { "aria-expanded": false },
    onSelect: () => setOthers(true),
  };
  return (
    <OptionLinks
      flat
      className="arrival-opts"
      options={[
        ...primary.map(plan),
        ...(others ? secondary.map(plan) : [more]),
        ...(mayAddKey
          ? [
              {
                value: "key",
                leading: <ProviderStack ids={[...KEY_MARKS]} />,
                title: t("connectAi.key.title"),
                description: (
                  <>
                    {/* Every maker a key can be for, as the other plans' row names its plans: OpenRouter is one. */}
                    {joinNames(
                      PROVIDERS.map((p) => p.label),
                      t,
                    )}
                    <span className="ac-optrow__desc">{t("connectAi.key.sub")}</span>
                  </>
                ),
                onSelect: () => onPick("key"),
              } satisfies OptionLinkItem,
            ]
          : []),
        card(
          FREE,
          <ProviderLogo id={planMark(FREE)} size="xs" off={dims(FREE)} />,
          t("arrival.connect.free"),
          t("arrival.connect.freeText"),
        ),
      ]}
    />
  );
}
