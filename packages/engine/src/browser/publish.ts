import { connectorsForUrl, signsInByBrowser } from "../connectors/sites";
import type { ScreenStep } from "../screen/plan";

/**
 * Publishing through the browser asks a person first (ADR 0272 §5). On a site of a service that can be connected
 * through the browser (`CONNECTOR_SIGN_IN`: X, Instagram, TikTok, LinkedIn…), a step that would post, send, share or
 * buy runs only inside `browser_publish`, whose call shows the person what goes out (`text`, `media`) and waits for
 * their approval, as merge and deploy do. Every other browser tool stops before such a step and says so.
 */
export const BROWSER_PUBLISH_TOOL = "browser_publish";

/** Words on a control that sends something out of the account: a post, a reply, a message, a purchase. */
const SENDING =
  /\b(post|posts|publish|tweet|retweet|repost|reply|send|share|submit|upload|go live|schedule|buy|pay|order|checkout|place order|subscribe|postar|publicar|enviar|compartilhar|responder|repostar|agendar|comprar|pagar|finalizar|compartir|publier|envoyer|partager|veröffentlichen|senden|teilen|pubblica|invia|condividi)\b/i;
/** A field typed into before Enter that only searches: Enter there sends nothing. */
const SEARCHING = /\b(search|pesquis\w*|busca\w*|buscar|recherche\w*|suche\w*|cerca)\b/i;

/** The services a page is of, among those connected through the browser. */
export const browserServicesOf = (url: string | null | undefined) =>
  url ? connectorsForUrl(url).filter(signsInByBrowser) : [];

/**
 * The service a plan would publish on, or null. `pages`: where the browser is now (its last page, the profile's
 * service). A plan's own `open` steps count from where they are in the plan. `wordsOf`: what an element named by its
 * ref (`e12`) says, from the page's last look, so a ref can't pass for a target without words.
 */
export function publishesOn(
  steps: ScreenStep[],
  pages: { url?: string | null; connector?: string | null },
  wordsOf?: (target: string) => string | null,
) {
  // Where it is, when known; else the profile's service, which opens on its own site.
  let services = pages.url
    ? browserServicesOf(pages.url)
    : pages.connector && signsInByBrowser(pages.connector)
      ? [pages.connector]
      : [];
  let typed = false;
  for (const s of steps) {
    if (s.do === "open") {
      const opened = browserServicesOf(s.url);
      services = opened;
      typed = false;
      continue;
    }
    if (services.length === 0) continue;
    const target = wordsOf?.(s.target ?? "") ?? s.target ?? "";
    if (s.do === "fill") {
      if (!SEARCHING.test(target)) typed = true;
      continue;
    }
    if (s.do === "click" && SENDING.test(target)) return services[0] ?? null;
    if (s.do === "press" && /enter/i.test(s.key ?? "") && (typed || SENDING.test(target))) return services[0] ?? null;
  }
  return null;
}

/** What the model hears when a plan stops before publishing outside `browser_publish`. */
export const publishAsksText = (service: string) =>
  `Not done: this would publish or send on ${service}, which a person approves first. Nothing ran. Call ${BROWSER_PUBLISH_TOOL} with the steps that type and send it (the fills, then the click or key that posts), \`text\` with exactly the words that go out and \`media\` with what's attached: the person sees them on the approval card before anything is sent.`;

/**
 * A `browser_publish` call shows the person what goes out: every word a `fill` step types is in `text`, and a plan
 * that types nothing still says what it sends. Null when it does; else what to fix.
 */
export function publishShownProblem(steps: ScreenStep[], text: string, media: string[]) {
  const said = text.replace(/\s+/g, " ").trim();
  for (const s of steps) {
    if (s.do !== "fill" || SEARCHING.test(s.target ?? "")) continue;
    const typed = (s.text ?? "").replace(/\s+/g, " ").trim();
    if (typed && !said.includes(typed)) {
      return "Every word a `fill` step types must be in `text`, as typed: the person approves what they saw. Put the post's exact words in `text`.";
    }
  }
  if (!said && media.length === 0) return "Say what goes out: `text` with its words, or `media` with what's attached.";
  return null;
}
