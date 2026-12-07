/**
 * The router: who answers a message nobody mentioned an agent in (ADR 0074). The pieces live in `router/*`: the
 * question a step asks (`prompt.ts`), how its answer is read (`answer.ts`), the policy's pick (`select.ts`), social
 * messages (`social.ts`), the models that read (`llm.ts`, `models.ts`), and the decision of each message in
 * `router/route/*`. This file keeps the names the rest of the engine imports.
 */
import { parseRouterJson, parseRouterOutput, scoresOf } from "./router/answer";
import { createLlmRouterStrategy, ROUTER_MODEL_TIMEOUT_MS } from "./router/llm";
import { cheapModelForOrg, orgKeyProviders, orgModelProvider, smallModelFor } from "./router/models";
import { ROUTER_MESSAGE_CHARS, ROUTER_SYSTEM, ROUTER_SYSTEM_PERSONAL, routerPrompt, SPOKEN_TO } from "./router/prompt";
import {
  ALREADY_ANSWERED_THRESHOLD,
  asksAddressee,
  DEFAULT_ROUTER_POLICY,
  FOR_EVERYONE_THRESHOLD,
  type RouterPolicy,
  SPOKEN_TO_THRESHOLD,
  selectAgents,
  withAddressee,
} from "./router/select";
import { SOCIAL_REACTIONS, socialChoice, socialReaction } from "./router/social";
import {
  RouterChainEnd,
  RouterOutputError,
  RouterSkip,
  type RouterStrategy,
  type RoutingCandidate,
  type RoutingInput,
  type RoutingLine,
  type RoutingResult,
} from "./router/types";

export { AGENT_CHIME_IN_MAX_HOP } from "./messages";
export { isShortFollowUp } from "./router/route/names";
export { routeMessage } from "./router/route/route-message";
export {
  ACK_MAX_WORDS,
  AGENT_CHIME_IN_SCORE,
  ALONE_STRATEGY,
  ASKED_REPLY_WINDOW_MS,
  CLEAR_CHOICE,
  DEFAULT_CAP,
  DEFAULT_NEED,
  DEFAULT_PICKS_PER_HOUR,
  DEFAULT_STRATEGY,
  FOLLOW_UP,
  NAMED_OVER_CONTINUITY,
  NO_AGENT_NEED,
  PEOPLE_WINDOW_MS,
  ROUTER_QUIET_MS,
  ROUTER_SLICE,
  SOCIAL_REACTION_WINDOW_MS,
  SYSTEM_LINE_META,
  UNDER_NEED_GATE,
} from "./router/route/rules";
export type { RouteResult, RouterDeps, RoutingSetup } from "./router/route/types";
export {
  ALREADY_ANSWERED_THRESHOLD,
  asksAddressee,
  cheapModelForOrg,
  createLlmRouterStrategy,
  DEFAULT_ROUTER_POLICY,
  FOR_EVERYONE_THRESHOLD,
  orgKeyProviders,
  orgModelProvider,
  parseRouterJson,
  parseRouterOutput,
  ROUTER_MESSAGE_CHARS,
  ROUTER_MODEL_TIMEOUT_MS,
  ROUTER_SYSTEM,
  ROUTER_SYSTEM_PERSONAL,
  RouterChainEnd,
  RouterOutputError,
  type RouterPolicy,
  RouterSkip,
  type RouterStrategy,
  type RoutingCandidate,
  type RoutingInput,
  type RoutingLine,
  type RoutingResult,
  routerPrompt,
  SOCIAL_REACTIONS,
  SPOKEN_TO,
  SPOKEN_TO_THRESHOLD,
  scoresOf,
  selectAgents,
  smallModelFor,
  socialChoice,
  socialReaction,
  withAddressee,
};
