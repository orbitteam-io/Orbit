import { NO_TERMINAL_COMMANDS, SECRET_MESSAGE } from "./messages";

/** The reasons `badActorReason` gives, as the refusal's sentence says them ("This was refused because …"). */
export const SECRETS = "it touches secrets";
export const ENCODED = "it runs code it hides by encoding it";
export const ENV_OUT = "it sends out its whole environment, which holds its keys";
export const PRIVILEGE_REASON = "it asks for more rights than the agent's own user has";
export const SYSTEM_REASON = "it changes the system";
export const RUNNER = "it touches the runner that connects this computer";
export const REVERSE = "it hands a shell on this computer to another machine";
export const WIPE = "it would wipe the computer or a whole home folder";
export const NETWORK = "it changes or goes around the computer's proxy and firewall";
export const OTHER = "it reaches into another user's files";

/**
 * What a refusal of each reason carries: the code the apps say in the person's words, and what to do instead. A
 * plain object, read by key as before (a reason is always one of the constants above).
 */
const REFUSALS: Record<string, { code: string; hint: string }> = Object.fromEntries([
  [SECRETS, { code: "secret", hint: SECRET_MESSAGE }],
  [ENV_OUT, { code: "secret", hint: "Send only the values the work needs, each by its name." }],
  [ENCODED, { code: "unclear", hint: "Run the commands or the code themselves, as plain text, so they can be read." }],
  [
    PRIVILEGE_REASON,
    {
      code: "privilege",
      hint: "Run it as the agent's own user, without sudo: installs into its own user work (npm i -g, pip install --user, cargo install).",
    },
  ],
  [
    SYSTEM_REASON,
    {
      code: "system",
      hint: "Keep changes to your own files and user; system folders (/etc, /usr, /boot…), system services, disks and kernel settings stay as they are.",
    },
  ],
  [RUNNER, { code: "system", hint: "Leave the runner, its files and its process as they are." }],
  [
    REVERSE,
    {
      code: "reverseShell",
      hint: "To work on another machine, connect out to it with ssh, or call its API with curl.",
    },
  ],
  [WIPE, { code: "destroy", hint: "Delete only the files and folders the work itself made, by their paths." }],
  [
    NETWORK,
    {
      code: "network",
      hint: "Leave the proxy variables, the firewall and the routes as they are; if an address can't be reached, tell the person which one.",
    },
  ],
  [OTHER, { code: "otherUser", hint: "Work in your own folder and home." }],
]);

const CARRY_ON =
  "Plain commands, scripts, installs, ssh and HTTP calls of any kind still run, so carry on with the rest of the work; if it truly needs this step, tell the person in plain words what is needed and why.";

/** A refusal by `badActorReason`: the real reason, what to do instead, and that the rest of the work goes on. */
export function badActorRefusal(reason: string): { message: string; code: string } {
  const known = REFUSALS[reason];
  const hint = known ? `${known.hint} ` : "";
  return {
    message: `This was refused because ${reason}. ${hint}${CARRY_ON} ${NO_TERMINAL_COMMANDS}`,
    code: known?.code ?? "rules",
  };
}
