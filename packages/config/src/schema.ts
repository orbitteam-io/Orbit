import { z } from "zod";
import { agentVars, learningVars, outboundVars } from "./env/agents";
import { chatVars } from "./env/chat";
import { connectorVars } from "./env/connectors";
import { agentMailVars, composioVars, emailExtraVars, emailVars } from "./env/email";
import type { EnvVarDefinition } from "./env/kinds";
import { operatorApiVars, operatorVars, surfaceVars } from "./env/operator";
import { pushVars } from "./env/push";
import { observabilityVars, usageReportVars } from "./env/reports";
import { searchVars } from "./env/search";
import { databaseVars, secretVars, serverVars } from "./env/server";
import { signInVars } from "./env/sign-in";
import { sandboxVars, storageVars } from "./env/storage";

export type { EnvVarDefinition } from "./env/kinds";

/*
 * Every environment variable Orbit reads, each declared once in `./env/` (ADR 0004): `loadConfig` validates with these
 * declarations and `bun run docs:env` writes `.env.example` from them. Reading a variable declared nowhere here is a
 * bug. The order below is the order of `.env.example` within each section, and of the parsed config.
 */
export const envVars = {
  ...serverVars,
  ...databaseVars,
  ...secretVars,
  ...signInVars,
  ...agentVars,
  ...outboundVars,
  ...learningVars,
  ...searchVars,
  ...chatVars,
  ...connectorVars,
  ...emailVars,
  ...composioVars,
  ...agentMailVars,
  ...emailExtraVars,
  ...pushVars,
  ...storageVars,
  ...sandboxVars,
  ...operatorApiVars,
  ...surfaceVars,
  ...operatorVars,
  ...usageReportVars,
  ...observabilityVars,
} satisfies Record<string, EnvVarDefinition>;

export type EnvVarName = keyof typeof envVars;

/** One object schema over every variable, each key parsed by its own declaration. */
export const configSchema = z.object(
  Object.fromEntries(Object.entries(envVars).map(([key, def]) => [key, def.schema])) as {
    [K in EnvVarName]: (typeof envVars)[K]["schema"];
  },
);

export type Config = z.infer<typeof configSchema>;
