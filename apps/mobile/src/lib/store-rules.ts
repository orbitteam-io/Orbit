/** Billing remains separate from account registration. No purchase links or prompts on iOS. */
/** Whether the words say where the plan is paid, to someone who may pay it: never on iOS, where they read as anyone. */
export const saysWhereToPay = (mayPay: boolean, os: string) => mayPay && os !== "ios";

/** The plan's page on the website (`/org/<id>/settings/billing`), the one page a tap never opens on iOS. */
export const webPathOpens = (path: string, os: string) =>
  !(os === "ios" && /\/settings\/billing(?:[/?#]|$)/.test(path));
