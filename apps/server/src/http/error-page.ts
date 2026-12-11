import { serverText } from "@cyryx-orbit/i18n";
import { type AppLocale, appLocale } from "@cyryx-orbit/i18n/locale";
import { filePath } from "@cyryx-orbit/tokens/message-links";
import { LIT_MARK } from "@cyryx-orbit/ui/brand/lit-mark";
import type { Context, MiddlewareHandler } from "hono";
import { signInPage } from "../routes/app/context";

/**
 * A link a person opens in a browser (a file, a download, an export, an invite, a provider's return) that the API
 * answers with an error: a page in the product's look and the person's language, with the real cause and one way
 * out, in place of the JSON (ADR 0157). Same status. Programs (the apps, agents, scripts) keep the JSON.
 */

/** A person's browser opening an address (a link, the address bar), never a program reading JSON or a download. */
export function isPageRequest(headers: Headers, method: string): boolean {
  if (method !== "GET") return false;
  const mode = headers.get("sec-fetch-mode");
  if (mode) return mode === "navigate" && (headers.get("sec-fetch-dest") ?? "document") === "document";
  const accept = headers.get("accept") ?? "";
  const html = accept.indexOf("text/html");
  const json = accept.indexOf("application/json");
  return html >= 0 && (json < 0 || html < json);
}

export type PageCause = "signIn" | "file" | "link" | "version" | "format" | "busy" | "server" | "other";

/** What went wrong, from the API's answer: a file's absence and no access to it are one cause, as the API keeps them. */
export function causeOf(status: number, code: string, path: string): PageCause {
  if (status === 401) return "signIn";
  if (code === "artifact.version_not_found") return "version";
  if (code === "artifact.format_unavailable") return "format";
  if (status === 429) return "busy";
  if (status >= 500) return "server";
  if (status === 403 || status === 404 || status === 410) return /\/artifacts\//.test(path) ? "file" : "link";
  return "other";
}

/** The page's language: the person's saved one when signed in, else the landing's cookie, else English. */
export function pageLocale(c: Context): AppLocale {
  const saved = (c.var as { user?: { locale?: string | null } }).user?.locale;
  const cookie = /(?:^|;\s*)orbit_locale=([\w-]+)/.exec(c.req.header("cookie") ?? "")?.[1];
  return appLocale([saved, cookie]) ?? "en";
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch);

/**
 * The official logo, as `Logo` (packages/ui) shows it: the mark cut from the official picture (`LIT_MARK`, never
 * redrawn) and "orbıt" in Geist, the satellite's red dot over its "ı".
 */
const LOGO = `<span class="logo" role="img" aria-label="Orbit"><img class="logo__mark" src="${LIT_MARK}" alt=""><span class="logo__word" aria-hidden="true">orb<span class="logo__i">ı</span>t</span></span>`;

/**
 * The crew standing at the foot of the stage, as on sign-in (ADR 0280 addendum of 2026-12-08): the navigator in the
 * middle, then right, left, right, left. Each is its painting at rest with its digital eyes and the same one blinking
 * (`/stage/*`, drawn by packages/ui/scripts/stage-crew), so the styles alone make it breathe and blink.
 */
const CREW = ["cosmo", "nova", "kepler", "argo", "lyra"] as const;
const crew = CREW.map(
  (name, k) =>
    `<i class="orbi orbi--${k}"><i class="orbi__body"><img src="/stage/${name}-rest.webp" alt=""><img class="orbi__blink" src="/stage/${name}-blink.webp" alt=""></i></i>`,
).join("");

/**
 * Orbit's launch stage without a script (launch.css in the web app): the painted view from orbit before dawn, its sun
 * on the limb, twinkling stars, the crew along the foot and the question in a glass column under the logo. One scene
 * in both themes, as sign-in: the stage is always the night. The view arrives from the stars, the question with it, and the crew
 * breathes and blinks, all of it still under reduced motion. Where the web app's files are not served the night alone
 * stands, with the system's own sans in place of Geist.
 */
const CSS = `@font-face{font-family:Geist;font-style:normal;font-weight:100 900;font-display:swap;src:url(/fonts/geist-latin.woff2) format("woff2")}
:root{color-scheme:dark;--ink:#f4f6ff;--ink-2:rgb(220 226 255/.74);--faint:rgb(220 226 255/.5);--glass:rgb(10 13 28/.66);--sun:rgb(255 246 232);--font:Geist,"Segoe UI",system-ui,-apple-system,sans-serif}
*{box-sizing:border-box}
html{background:#03040b}
body{position:relative;margin:0;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow-x:hidden;padding:40px 16px clamp(160px,30vh,300px);color:var(--ink);font:15px/1.5 var(--font);-webkit-font-smoothing:antialiased;isolation:isolate}
.stage{position:fixed;inset:0;z-index:-1;overflow:hidden;pointer-events:none}
.world{position:absolute;left:50%;top:50%;width:max(100%,177.78vh);aspect-ratio:16/9;margin-left:calc(max(100%,177.78vh)/-2);margin-top:calc(max(100%,177.78vh)*.28125/-1);background:radial-gradient(60% 70% at 50% 30%,#0b1440,#03040b 70%);transform:scale(1.03)}
.world::before{content:"";position:absolute;inset:0;background:url(/launch/orbit-dawn.webp) center/cover no-repeat}
.sun{position:absolute;left:77.5%;top:54.6%;width:0;height:0}
.sun i,.sun::before,.sun::after{content:"";position:absolute;left:0;top:0;translate:-50% -50%;border-radius:50%}
.sun::before{width:1200px;height:420px;background:radial-gradient(closest-side,rgb(130 178 255/.4),rgb(255 110 150/.28) 45%,transparent);opacity:.55}
.sun::after{width:460px;height:160px;background:radial-gradient(closest-side,rgb(255 150 86/.6),transparent);opacity:.8}
.sun i{width:14px;height:7px;background:var(--sun);box-shadow:0 0 12px 5px var(--sun),0 0 40px 14px rgb(255 214 170/.45)}
.stars{position:absolute;inset:0;mask-image:linear-gradient(180deg,#000,#000 34%,transparent 48%);-webkit-mask-image:linear-gradient(180deg,#000,#000 34%,transparent 48%)}
.stars i{position:absolute;inset:0;background-repeat:repeat}
.stars i:nth-child(1){background-image:radial-gradient(1px 1px at 20px 30px,#fff,transparent),radial-gradient(1px 1px at 120px 80px,#cfd8ff,transparent),radial-gradient(1.5px 1.5px at 200px 160px,#fff,transparent),radial-gradient(1px 1px at 60px 190px,#e6dcff,transparent);background-size:240px 240px;opacity:.6}
.stars i:nth-child(2){background-image:radial-gradient(1.5px 1.5px at 50px 120px,#fff,transparent),radial-gradient(1.5px 1.5px at 300px 40px,#d9d2ff,transparent),radial-gradient(2px 2px at 220px 300px,#fff,transparent);background-size:370px 370px;opacity:.8}
.veil{position:absolute;inset:0;background:linear-gradient(180deg,rgb(2 3 9/.45),transparent 22%),radial-gradient(120% 90% at 50% 45%,transparent 55%,rgb(0 0 0/.55))}
.crew{position:absolute;left:50%;bottom:clamp(8px,3vh,28px);display:flex;align-items:flex-end;gap:clamp(4px,2vw,40px);translate:-50% 0}
.orbi{display:block;filter:drop-shadow(0 16px 18px rgb(0 0 0/.5)) drop-shadow(5px -2px 12px rgb(255 170 120/.28))}
.orbi__body{position:relative;display:block;width:clamp(86px,11vw,150px);aspect-ratio:1;transform-origin:50% 100%}
.orbi__body img{position:absolute;inset:0;width:100%;height:100%}
.orbi__blink{opacity:0}
.orbi--0,.orbi--4{scale:.78;translate:0 -18px}
.orbi--1,.orbi--3{scale:.88;translate:0 -6px}
.orbi--2 .orbi__body{width:clamp(110px,14vw,190px)}
.logo{display:inline-flex;align-items:center;gap:.22em;margin-bottom:22px;font-size:40px;font-weight:560;letter-spacing:-.045em;line-height:1;filter:drop-shadow(0 2px 10px rgb(0 0 0/.7)) drop-shadow(0 0 22px rgb(120 160 255/.35))}
.logo__mark{width:1.5em;height:1.5em;margin:-.25em -.05em -.25em -.15em;transform:scale(1.34)}
.logo__word{white-space:nowrap}
.logo__i{position:relative;display:inline-block}
.logo__i::after{content:"";position:absolute;left:50%;top:.1em;width:.17em;height:.17em;margin-left:-.085em;border-radius:50%;background:radial-gradient(circle at 35% 30%,#ffe0d4,#ff4a3a 40%,#8c1612);box-shadow:0 0 .3em rgb(255 74 58/.85)}
main{display:flex;flex-direction:column;gap:10px;width:min(100%,460px);padding:28px;border:1px solid transparent;border-radius:24px;background:linear-gradient(180deg,rgb(255 255 255/.06),transparent 36%) padding-box,linear-gradient(var(--glass),var(--glass)) padding-box,linear-gradient(180deg,rgb(255 255 255/.22),rgb(255 255 255/.06) 30%,rgb(255 255 255/.04) 70%,rgb(140 180 255/.22)) border-box;box-shadow:0 50px 140px -40px rgb(0 0 0/.9),0 0 0 1px rgb(0 0 0/.4),0 0 90px -30px rgb(90 130 255/.28);-webkit-backdrop-filter:blur(30px) saturate(1.5);backdrop-filter:blur(30px) saturate(1.5)}
h1{margin:0;font-size:24px;line-height:30px;font-weight:650;letter-spacing:-.025em;text-wrap:balance}
p{margin:0;color:var(--ink-2);text-wrap:pretty}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.btn{display:inline-flex;align-items:center;justify-content:center;height:40px;padding:0 18px;border-radius:12px;background:var(--ink);color:#0b0a1f;font-size:14px;font-weight:600;line-height:normal;text-decoration:none;box-shadow:0 0 0 1px rgb(255 255 255/.2),0 8px 30px rgb(109 92 255/.4);transition:transform .2s ease,box-shadow .2s ease}
.btn:hover{transform:translateY(-1px);box-shadow:0 0 0 1px rgb(255 255 255/.3),0 10px 36px rgb(109 92 255/.6)}
.btn:focus-visible{outline:none;box-shadow:0 0 0 2px #03040b,0 0 0 4px var(--ink)}
.id{font-size:13px;color:var(--faint);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
@media (prefers-reduced-motion:no-preference){
.world{animation:arrive 1.8s cubic-bezier(.16,1,.3,1) both}
.stars i:nth-child(1){animation:twinkle 4s ease-in-out infinite alternate}
.stars i:nth-child(2){animation:twinkle 6s ease-in-out -2s infinite alternate}
.logo,main{animation:rise .9s cubic-bezier(.16,1,.3,1) .15s both}
main{animation-delay:.25s}
.crew{animation:rise 1.1s cubic-bezier(.16,1,.3,1) .5s both}
.orbi__body{animation:breathe 4.6s ease-in-out infinite}
.orbi__blink{animation:blink 5.2s steps(1) infinite}
.orbi--1 .orbi__body{animation-duration:5.3s;animation-delay:-1.4s}.orbi--1 .orbi__blink{animation-duration:6.1s;animation-delay:-2s}
.orbi--2 .orbi__body{animation-duration:4.2s;animation-delay:-.6s}.orbi--2 .orbi__blink{animation-duration:4.7s;animation-delay:-3.1s}
.orbi--3 .orbi__body{animation-duration:5.8s;animation-delay:-2.2s}.orbi--3 .orbi__blink{animation-duration:7.3s;animation-delay:-.8s}
.orbi--4 .orbi__body{animation-duration:4.9s;animation-delay:-3s}.orbi--4 .orbi__blink{animation-duration:5.7s;animation-delay:-4.2s}
.btn{transition:transform .2s ease,box-shadow .2s ease}
}
@keyframes arrive{from{scale:1.3;translate:0 10%;filter:brightness(.25) saturate(.6)}}
@keyframes rise{from{opacity:0;translate:0 14px}}
@keyframes twinkle{from{opacity:.35}}
@keyframes breathe{0%,100%{transform:translateY(0) scale(1,1)}50%{transform:translateY(-7px) scale(.985,1.02)}}
@keyframes blink{0%,95%{opacity:0}96%,99%{opacity:1}}
@media (max-width:720px){.world{margin-left:calc(max(100%,177.78vh)*-.7)}.orbi--0,.orbi--4{display:none}}
@media (max-width:639px){body{justify-content:flex-start;padding-top:40px}.logo{font-size:32px}main{padding:22px}.btn{flex:1 1 100%}}
@media (max-height:560px){.crew{display:none}body{padding-bottom:28px}}`;

/** Only its own styles, the logo's picture and the web app's stage pictures and font: nothing runs. */
export const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export interface ErrorPageInput {
  cause: PageCause;
  locale: AppLocale;
  /** Where its one way out goes: sign in and come back, the latest version, this address again, the app. */
  action: string;
  /** The request's id, said on a failure of ours. */
  errorId?: string;
}

/** The button each cause offers. */
const ACTION_KEY: Record<PageCause, string> = {
  signIn: "signIn",
  file: "open",
  link: "open",
  version: "latest",
  format: "file",
  busy: "retry",
  server: "retry",
  other: "open",
};

export function errorPageHtml({ cause, locale, action, errorId }: ErrorPageInput): string {
  const say = (key: string, vars?: Record<string, string>) => escapeHtml(serverText(locale, `linkErrors.${key}`, vars));
  const title = say(`${cause}.title`);
  const id = cause === "server" && errorId ? `<p class="id">${say("errorId", { id: errorId })}</p>` : "";
  return `<!doctype html>
<html lang="${locale}" translate="no">
<head>
<meta charset="utf-8">
<meta name="google" content="notranslate">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${title}</title>
<style>${CSS}</style>
</head>
<body>
<div class="stage" aria-hidden="true"><div class="world"><span class="sun"><i></i></span></div><div class="stars"><i></i><i></i></div><div class="veil"></div><div class="crew">${crew}</div></div>
${LOGO}
<main>
<h1>${title}</h1>
<p>${say(`${cause}.text`)}</p>
${id}<div class="actions"><a class="btn btn--primary" href="${escapeHtml(action)}">${say(`action.${ACTION_KEY[cause]}`)}</a></div>
</main>
</body>
</html>`;
}

/** The app's path of a file (the Drive with it open), from a file route's path: `/api/app/organizations/<org>/artifacts/<id>/…`. */
function fileAppLink(path: string): string | null {
  const m = /^\/api\/app\/organizations\/([0-9a-f-]{36})\/artifacts\/([0-9a-f-]{36})(?:\/|$)/i.exec(path);
  return m?.[1] && m[2] ? filePath(m[1], m[2]) : null;
}

/**
 * After every API route: a browser's navigation answered with an API error gets the page instead, with the same
 * status. The JSON's code says the cause; the request decides the way out. Its links are paths, so the way out stays
 * at the origin the browser asked (a native server's loopback origin keeps its own sign-in, ADR 0265 §5).
 */
export function errorPages(): MiddlewareHandler {
  return async (c, next) => {
    await next();
    const res = c.res;
    if (res.status < 400 || !isPageRequest(c.req.raw.headers, c.req.method)) return;
    if (!res.headers.get("content-type")?.startsWith("application/json")) return;
    const code = await res
      .clone()
      .json()
      .then((b: unknown) => {
        const said = (b as { error?: { code?: unknown } } | null)?.error?.code;
        return typeof said === "string" ? said : "";
      })
      .catch(() => "");
    const cause = causeOf(res.status, code, c.req.path);
    const file = fileAppLink(c.req.path);
    const here = `${c.req.path}${new URL(c.req.url).search}`;
    const action =
      cause === "signIn"
        ? signInPage(here)
        : cause === "version" || cause === "format"
          ? (file ?? "/")
          : cause === "busy" || cause === "server"
            ? here
            : "/";
    const html = errorPageHtml({ cause, locale: pageLocale(c), action, errorId: c.get("requestId") as string });
    c.res = new Response(html, {
      status: res.status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": PAGE_CSP,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        vary: "accept, sec-fetch-mode, cookie",
      },
    });
  };
}
