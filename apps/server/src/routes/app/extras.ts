import type { PushSender, ReadAloudVoice } from "@cyryx-orbit/adapters";
import type {
  ArtifactDeps,
  BrowserLive,
  ChromeHub,
  ContextDeps,
  GifKey,
  GitHubAppSettings,
  GitProxyDeps,
  GyroKey,
  InstagramDeps,
  LiveDeps,
  LiveDocs,
  LiveImages,
  LocalSpeech,
  McpConnect,
  ModelGateway,
  ResolveHost,
  RouterDeps,
  SandboxDeps,
  ServerApps,
  SpeechSettings,
  StorageDeps,
  StreamBroker,
  Talker,
  VoiceDeps,
  WhatsAppDeps,
} from "@cyryx-orbit/engine";

/**
 * Backend services the app API needs beyond the core deps (owned by the
 * backend; extended per phase). Everything is optional so tests and the web
 * app's own routes don't have to provide them.
 */
export interface AppExtras {
  /** Outbound HTTP: OAuth token exchanges, provider key checks (tests inject a fake). */
  http?: typeof fetch;
  /** How to open MCP sessions (tests: in-process servers). */
  mcpConnect?: McpConnect;
  /** DNS for the SSRF guard on URLs people type (tests: fake). */
  resolveHost?: ResolveHost;
  /** Query embeddings for search (the Model Gateway's `embed`, which records usage). */
  embed?: ModelGateway["embed"];
  /** Context deps (cheap-model calls such as schedule parsing). */
  context?: ContextDeps;
  /** Org storage settings and the blob resolver (Drive, artifacts). */
  storage?: StorageDeps;
  artifacts?: ArtifactDeps;
  /** Agents' computers (ADR 0025): the machine hub, Run code settings and git; null/absent = none on this server. */
  sandbox?: SandboxDeps | null;
  /** The git proxy for agents' computers (ADR 0024); absent = off. */
  gitProxy?: GitProxyDeps;
  /** Outbound HTTP to GitHub for the desktop app's releases (ADR 0036; tests inject a fake GitHub). */
  desktopFetch?: typeof fetch;
  /** The person's own Chrome through Orbit's extension (ADR 0277): a removed link closes its socket; absent = none. */
  chromeHub?: ChromeHub;
  /** The agent browser's live view (ADR 0040): handoff changes switch its stream; absent = handoffs only. */
  browserLive?: BrowserLive;
  /** Agents' desktop and terminal streams on this server (ADR 0058): who watches; absent = none counted. */
  streams?: StreamBroker;
  /** Agents' conversation layer: fast replies while their task works or waits; absent = none. */
  talker?: Talker;
  /** WhatsApp's agent chats (ADR 0281): linking a pasted key. Absent: the routes answer `surface.off`. */
  whatsapp?: WhatsAppDeps;
  /** Instagram's direct messages (ADR 0283): Meta's webhook. Absent: it answers 404. */
  instagram?: InstagramDeps;
  /** The router of messages nobody mentioned ("Responder agora" routes one again); null/absent = routing off. */
  router?: RouterDeps | null;
  /**
   * The push relay's sender (ADR 0152, ADR 0178, `PUSH_RELAY_SERVE`): Firebase and APNs; absent = one made from
   * `FIREBASE_SERVICE_ACCOUNT` and `APNS_KEY`, null = no relay.
   */
  pushRelaySender?: PushSender | null;
  /** The installation's Gyro key, for its owner's routes (ADR 0073); absent = those routes answer 404. */
  gyroKey?: GyroKey;
  /**
   * The installation's GIPHY key, for its owner's routes (ADR 0091, amended 2026-10-31); absent (Orbit's own
   * servers) = those routes answer 404.
   */
  gifKey?: GifKey;
  /** The server's GitHub App (ADR 0156): env or made from Settings; absent = `GITHUB_APP_*` alone. */
  githubApp?: GitHubAppSettings;
  /**
   * The server's own apps at the services people sign in to (ADR 0271): env or saved in Settings; absent =
   * `CONNECTOR_*` alone, and the owner's routes answer 404.
   */
  serverApps?: ServerApps;
  /** Speech engines and what voice messages need (ADR 0100); absent: no voice messages. */
  speech?: SpeechSettings;
  /** The helper on this computer its owner may set up (`speech-local.ts`); absent: not offered here. */
  speechLocal?: LocalSpeech | null;
  voice?: VoiceDeps;
  callSpeechFetch?: typeof fetch;
  /** The voice that reads replies aloud (ADR 0273): a test's; absent, `READ_ALOUD_URL`'s; null, none. */
  readAloud?: ReadAloudVoice | null;
  /** Live files (ADR 0196): the documents this process hosts; absent: their routes answer 500. */
  live?: LiveDocs;
  /** What the live files' engine functions take (creating one, its pictures, office files, ADR 0198). */
  liveDeps?: LiveDeps;
  /** Pictures on canvases (ADR 0197); absent: made from `artifacts`, `live` and the context's gateway. */
  images?: LiveImages;
}
