import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { createFakeEmailSender, EmailError } from "@cyryx-orbit/adapters";
import { eq, schema } from "@cyryx-orbit/db";
import {
  createJobHandlers,
  defaultEmailFrom,
  deliverQueuedEmail,
  drainOutbox,
  EMAIL_DARK_HEAD,
  EMAIL_PICTURES,
  type EmailArt,
  type EmailTemplate,
  emailArtAt,
  emailArtFor,
  emailAssistant,
  emailCrew,
  grantScopes,
  postPersonMessage,
  queueApprovalDigests,
  queueBudgetEmail,
  queueEmail,
  queueInvitationEmail,
  RIGHT_HAND_DEFAULTS,
  renderEmail,
  sendQueuedEmail,
} from "../src";
import { BREAK } from "../src/email/inert";
import { ASSISTANT_LOOK } from "../src/email/layout";
import { EMAIL_SAMPLES } from "./email-samples";
import { addMember, type Fixture, setup } from "./fixtures";
import { ALL_GITHUB_SCOPES, fakeGithub } from "./tool-fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const art = emailArtAt("https://x.test");
const WEB_DIR = resolve(import.meta.dir, "../../../apps/web/public");
/** Every field people type or agents write. */
const TYPED = [
  "orgName",
  "inviterName",
  "inviterEmail",
  "email",
  "newEmail",
  "title",
  "agentName",
  "name",
  "approverName",
  "reason",
  "byName",
  "appName",
  "display",
  "text",
];
const SENTINEL = "Zq9 evil.com";
const withoutUrls = (s: string) => s.replace(/https?:\/\/\S+/g, "");
/** The headline as it reads: its last words keep together in a span of their own. */
const headline = (html: string) =>
  (html.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1] ?? "?").replace(/<[^>]+>/g, "").replaceAll("&#39;", "'");
const buttons = (t: EmailTemplate) =>
  [...renderEmail(t, art).html.matchAll(/<a class="btn" href="([^"]*)"[^>]*>.*?<span[^>]*>([^<]*)<\/span>/g)].map(
    (m) => ({ url: (m[1] ?? "").replaceAll("&amp;", "&"), label: (m[2] ?? "").replaceAll("&#39;", "'") }),
  );

function poisoned(t: EmailTemplate, value = SENTINEL): EmailTemplate {
  const o = structuredClone(t) as Record<string, unknown>;
  for (const k of TYPED) if (typeof o[k] === "string") o[k] = value;
  if (Array.isArray(o.items)) o.items = o.items.map((i) => ({ ...i, agentName: value, title: value }));
  if (Array.isArray(o.orgNames)) o.orgNames = o.orgNames.map(() => value);
  for (const side of ["was", "now"]) if (o[side]) o[side] = { ...(o[side] as object), names: [value] };
  for (const list of ["topStalls", "topNoise"])
    if (Array.isArray(o[list])) o[list] = (o[list] as object[]).map((w) => ({ ...w, name: value }));
  // A first agent as the person's AI proposed it (ADR 0264): its name, role and first day are typed words too.
  if (o.picked) o.picked = { ...(o.picked as object), agentName: value, role: value, today: [value] };
  return o as EmailTemplate;
}

describe("every email, in both languages", () => {
  for (const [id, sample] of Object.entries(EMAIL_SAMPLES)) {
    for (const locale of ["en", "pt-BR"] as const) {
      const t = { ...sample, locale } as EmailTemplate;
      test(`${id} in ${locale}`, () => {
        const e = renderEmail(t, art);
        expect(e.html).toContain(`<html lang="${locale}"`);
        expect(e.preheader.length).toBeGreaterThanOrEqual(10);
        expect(e.html).toMatch(
          new RegExp(
            `<body[^>]*>\\n<div style="[^"]*">${e.preheader.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "&#39;")}`,
          ),
        );
        expect(e.text.startsWith(headline(e.html))).toBe(true);
        for (const b of buttons(t)) expect(e.text).toContain(`${b.label}: ${b.url}`);
        expect(`${e.subject}${e.html}${e.text}`).not.toMatch(/undefined|null|\{\w+\}/);
        expect(e.html.length).toBeLessThan(60_000);
        for (const [, css = ""] of e.html.matchAll(/<style>([\s\S]*?)<\/style>/g))
          expect(css.length).toBeLessThan(8_000);
        // The other language never leaks in (a reset link holds "password").
        expect(withoutUrls(e.text)).not.toMatch(
          locale === "en" ? /você|convite|senha|e-mail/i : /\b(you|invitation|password)\b/i,
        );
        // Our words only in the subject, preheader, headline and buttons; typed words inert in the body.
        const p = renderEmail(poisoned(t), art);
        for (const s of [p.subject, p.preheader, headline(p.html)]) {
          expect(s).not.toContain("Zq9");
        }
        for (const b of buttons(poisoned(t))) expect(b.label).not.toContain("Zq9");
        expect(p.html).not.toContain("evil.com");
        expect(p.text).not.toContain("evil.com");
        // No em dashes or semicolons in our words.
        expect([e.subject, e.preheader, e.text].join("\n")).not.toMatch(/—|;/);
      });
    }
    test(`${id}: snapshot`, () => {
      expect(renderEmail(sample, art).html).toMatchSnapshot();
    });
  }

  test("every kind has a sample, so the preview and a send to a test inbox show them all", () => {
    const kinds: Record<EmailTemplate["kind"], true> = {
      verify_email: true,
      password_reset: true,
      invitation: true,
      invite_request: true,
      calendar_invite: true,
      waitlist_confirm: true,
      early_access: true,
      early_access_allowed: true,
      budget: true,
      approval_digest: true,
      computer_ready: true,
      join_request: true,
      join_answer: true,
      join_code: true,
      deletion_code: true,
      email_change_code: true,
      email_change_link: true,
      email_changed: true,
      surface_linked: true,
      surface_unlinked: true,
      surface_pin_reset: true,
      surface_pin_locked: true,
      workspace_deleting: true,
      workspace_restored: true,
      account_deleted: true,
      account_deleting: true,
      app_connected: true,
      plan_opened: true,
      account_opened: true,
      plan_lent: true,
      plan_waiting: true,
      support_reply: true,
      autonomy_report: true,
    };
    expect(new Set<string>(Object.values(EMAIL_SAMPLES).map((t) => t.kind))).toEqual(new Set(Object.keys(kinds)));
  });
});

describe("the look", () => {
  const verify = EMAIL_SAMPLES["verify_email.en"] as EmailTemplate;

  test("dark: every email declares both schemes and carries our dark design, nothing keeps a client light", () => {
    for (const [id, t] of Object.entries(EMAIL_SAMPLES)) {
      const { html } = renderEmail(t, art);
      expect(html, id).toContain(EMAIL_DARK_HEAD);
      expect(html, id).not.toContain("light only");
      // The Gmail apps darken fills and text but leave a gradient as drawn: none inline, only the head's.
      expect(html, id).not.toMatch(/style="[^"]*(linear|radial)-gradient/);
    }
  });

  test("light and dark: the workspace's white card and its graphite night, under the official picture", () => {
    const { html } = renderEmail(verify, art);
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain(":root{color-scheme:light dark;");
    // Light inline, the night where a client applies an email's own dark design.
    expect(html).toContain('<body class="body bg" style="margin:0;padding:0;width:100%;background:#f4f5fa;');
    expect(html).toContain('<td class="pad" style="background:#ffffff;');
    expect(html).toContain("@media (prefers-color-scheme:dark){.bg{background-color:#0b0c11!important}");
    expect(html).toContain("[data-ogsb] .ink{color:#f2f2ef!important}");
    expect(html).toContain(".pad{background-color:#17181d!important}");
    // A live wordmark remains when images are blocked. The horizon fits the card even on a phone.
    expect(html).toContain('<td class="padh" align="center" style="background-color:#03050c;');
    expect(html).toContain('href="https://x.test" target="_blank" style="display:inline-block;text-decoration:none;');
    expect(html).toContain(">Orbit</span></a>");
    expect(html).toContain(
      'src="https://x.test/email/horizon-v1.jpg" width="550" height="50" alt="" style="display:block;width:100%;',
    );
    expect(html).not.toContain("hero-v1.jpg");
    // The page's stars, in both themes, only where the pictures are linked.
    expect(html).toContain("background-image:url('https://x.test/email/stars-light-v1.png')");
    expect(html).toContain("background-image:url('https://x.test/email/stars-dark-v1.png')");
    // The official icon sits alongside the wordmark.
    expect(html).toContain('<img src="https://x.test/email/icon-v3.png" width="32" height="32" alt=""');
    // No crown, logo row or space band of the earlier looks.
    for (const old of ["crown-v", "logo-ink", "logo-bone", "space-band", "masthead"]) expect(html).not.toContain(old);
  });
  test("the join code: first in the subject, large in a well, alone on its line, and no button", () => {
    const sample = EMAIL_SAMPLES["join_code.en"] as Extract<EmailTemplate, { kind: "join_code" }>;
    for (const [locale, subject, body] of [
      ["en", "482913 is your Orbit code", "Type this code on the page to ask to join"],
      ["pt-BR", "482913 é seu código do Orbit", "Digite este código na página para pedir para entrar na"],
    ] as const) {
      const e = renderEmail({ ...sample, locale, orgName: "Acme evil.com" }, art);
      expect(e.subject).toBe(subject);
      expect(e.text).toContain(`\n\n${body} Acme evil.${BREAK}com.\n\n482913\n\n`);
      // On the night, in both themes.
      expect(e.html).toContain(
        'letter-spacing:8px;font-variant-numeric:tabular-nums;color:#f6f3ec;text-align:center">482913</td>',
      );
      expect(e.html).toContain('<td class="sky" align="center"');
      expect(e.html).not.toContain('class="btn"');
      expect(e.html).not.toContain("evil.com");
    }
  });

  test("without EMAIL_FROM, the sender is Orbit at this server's host", () => {
    expect(defaultEmailFrom("https://orbitteam.io")).toBe("Orbit <ping@orbitteam.io>");
    expect(defaultEmailFrom("https://chat.acme.com:8443/")).toBe("Orbit <ping@chat.acme.com>");
  });

  test("the footer says who sent it: Orbit, or a self-hosted server by its host", () => {
    expect(renderEmail(verify, emailArtAt("https://orbitteam.io")).text).toContain("\nSent by Orbit.\n");
    expect(renderEmail(verify, emailArtAt("https://chat.acme.com/")).text).toContain(
      "\nSent by the Orbit server at chat.acme.com.\n",
    );
    expect(renderEmail({ ...verify, locale: "pt-BR" }, emailArtAt("https://chat.acme.com")).text).toContain(
      "Enviado pelo servidor do Orbit em chat.acme.com.",
    );
  });

  test("on a narrow screen the host moves to the next line whole, with the word before it, never split at a hyphen", () => {
    const box = emailArtAt("https://161-97-103-35.sslip.io");
    expect(renderEmail(verify, box).html).toContain(
      'Sent by the Orbit server <span style="display:inline-block">at 161-97-103-35.sslip.io.</span></p>',
    );
    expect(renderEmail({ ...verify, locale: "pt-BR" }, box).html).toContain(
      'Enviado pelo servidor do Orbit <span style="display:inline-block">em 161-97-103-35.sslip.io.</span></p>',
    );
    expect(renderEmail(verify, box).text).toContain("\nSent by the Orbit server at 161-97-103-35.sslip.io.\n");
    // Too long to share a 320 px line with the word before it, which would split it again or leave the word alone on
    // a line: it moves down alone.
    for (const host of ["ec2-203-0-113-25.compute-1.amazonaws.com", "orbit.consultoriaempresarialpaulista.com.br"]) {
      const far = emailArtAt(`https://${host}`);
      expect(renderEmail(verify, far).html).toContain(
        `Sent by the Orbit server at <span style="display:inline-block">${host}.</span></p>`,
      );
      expect(renderEmail({ ...verify, locale: "pt-BR" }, far).html).toContain(
        `Enviado pelo servidor do Orbit em <span style="display:inline-block">${host}.</span></p>`,
      );
      expect(renderEmail(verify, far).text).toContain(`\nSent by the Orbit server at ${host}.\n`);
    }
  });

  test("a closing line's last words move down together: no word alone on the last line, no e-mail split at its hyphen", () => {
    const code = EMAIL_SAMPLES["join_code.en"] as EmailTemplate;
    expect(renderEmail(code, art).html).toContain(
      'ask, <span style="display:inline-block">ignore this email.</span></p>',
    );
    expect(renderEmail({ ...code, locale: "pt-BR" }, art).html).toContain(
      'você, <span style="display:inline-block">ignore este e-mail.</span></p>',
    );
    expect(renderEmail(EMAIL_SAMPLES["join_request.pt-BR"] as EmailTemplate, art).html).toContain(
      'Todos os pedidos <span style="display:inline-block">em espera estão em Membros.</span></p>',
    );
    expect(renderEmail({ ...code, locale: "pt-BR" }, art).text).toContain(
      "\n\nVale por 10 minutos. Se não foi você, ignore este e-mail.\n\n",
    );
  });

  test("every text keeps its last two words together, in every email: none ends on a word alone", () => {
    const nobr = '<span style="display:inline-block">';
    const html = (id: string) => renderEmail(EMAIL_SAMPLES[id] as EmailTemplate, art).html;
    expect(html("verify_email.pt-BR")).toContain(`pode ignorar ${nobr}este e-mail.</span></p>`);
    expect(html("join_request.pt-BR")).toContain(`e pediu ${nobr}para entrar.</span></p>`);
    expect(html("join_code.en")).toContain(`Souza Bakery ${nobr}on Orbit.</span></p>`);
    // A name in bold moves down with its period, still bold.
    expect(html("join_code.en")).toContain(
      `to ask to join ${nobr}<b class="ink" style="font-weight:600;color:#151514">Souza Bakery</b>.</span></p>`,
    );
    expect(html("computer_ready-ai.pt-BR")).toContain(`dos seus agentes ${nobr}está pronto</span></h1>`);
    // Headlines and paragraphs of every kind, the fallback's words before its address (which breaks anywhere); the
    // plain text is as written.
    for (const id of Object.keys(EMAIL_SAMPLES)) {
      const texts = [...html(id).matchAll(/<(h1|p) class="(?:h1 ink|tx|mu|fa)"[^>]*>(.*?)<\/\1>/g)]
        .map(([, , inner = ""]) => inner.split("<br>")[0] ?? "")
        .filter((inner) => inner.replace(/<[^>]+>/g, "").split(" ").length > 2);
      expect(texts.length).toBeGreaterThan(2);
      const loose = texts.filter((inner) => {
        const tail = new RegExp(`${nobr}((?:(?!</?span)[^])*)</span>$`).exec(inner)?.[1];
        return !tail || tail.replace(/<[^>]+>/g, "").split(" ").length < 2;
      });
      expect({ id, loose }).toEqual({ id, loose: [] });
    }
    expect(renderEmail(EMAIL_SAMPLES["verify_email.pt-BR"] as EmailTemplate, art).text).toContain(
      "Se não foi você que se cadastrou, pode ignorar este e-mail.\n",
    );
  });

  test("the card's last block keeps only the room its ink needs: as much under the content as over the headline", () => {
    for (const [id, sample] of Object.entries(EMAIL_SAMPLES)) {
      const { html } = renderEmail(sample, art);
      const card = html.slice(html.indexOf('<td class="pad"'), html.indexOf("\n</td></tr>\n</table>\n</td></tr>"));
      const last = card.slice(card.lastIndexOf("\n") + 1);
      // 2 px under a line of text; 6 px under the button for its shadow, 4 in dark, where the shadow doesn't show.
      expect({ id, last }).toEqual({
        id,
        last: expect.stringMatching(
          /^<p class="mu" style="margin:0 0 2px;|^<table class="end-btn" [^>]*"margin:8px 0 6px">/,
        ),
      });
    }
    expect(renderEmail(verify, art).html).toContain(".end-btn{margin-bottom:4px!important}");
    // Between blocks the room stays as it was.
    expect(renderEmail(EMAIL_SAMPLES["join_request.en"] as EmailTemplate, art).html).toContain(
      '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px">',
    );
  });
});

describe("the computer ready email's button: its first step", () => {
  const base = EMAIL_SAMPLES["computer_ready-ai.en"] as Extract<EmailTemplate, { kind: "computer_ready" }>;
  const button = (needsAi: boolean, hasAgents: boolean, url = base.url) => {
    const [b] = buttons({ ...base, needsAi, hasAgents, url });
    return `${b?.label} ${b?.url}`;
  };

  test("connect the AI, give a first task, or create an agent first, from the workspace's URL of any job", () => {
    expect(button(true, true)).toBe(`Connect your AI ${base.url}?connect=ai`);
    expect(button(false, true)).toBe(`Give a first task ${base.url}`);
    expect(button(true, false)).toBe(`Create an agent ${base.url}/agents/new`);
    expect(button(false, false)).toBe(`Create an agent ${base.url}/agents/new`);
    expect(button(true, true, `${base.url}?connect=ai`)).toBe(`Connect your AI ${base.url}?connect=ai`);
    expect(button(true, true, `${base.url}/`)).toBe(`Connect your AI ${base.url}?connect=ai`);
  });

  test("the steps count only those shown, in both parts", () => {
    const steps = (t: Partial<typeof base>) => renderEmail({ ...base, ...t }, art).text;
    expect(steps({})).toContain(
      "Next steps\n\n1. Connect your AI. Sign in with your Claude or ChatGPT plan, another AI's coding plan, or an API key. Your agents think with it.\n2. Give a first task.",
    );
    expect(steps({ needsAi: false })).toContain("Next steps\n\n1. Give a first task.");
    expect(steps({ needsAi: false })).toContain("\n2. Watch them work.");
    expect(steps({ hasAgents: false })).toContain(
      "\n1. Create an agent. It works on this computer from the start.\n2. Connect your AI.",
    );
    expect(steps({ hasAgents: false, needsAi: false })).not.toContain("Connect your AI");
    expect(steps({ locale: "pt-BR", specs: { cpus: 1, memoryGb: 7.8, diskGb: 100 } })).toContain(
      "CPUs: 1\nMemória: 7,8 GB\nDisco: 100 GB",
    );
    const html = renderEmail(base, art).html;
    expect(html.match(/<td class="num"/g)).toHaveLength(3);
    // The section's title as the app's labels: small capitals, muted.
    expect(html).toContain('<h2 class="mu"');
    expect(html).toContain("letter-spacing:0.09em;text-transform:uppercase");
  });
});

describe("the picture over the headline", () => {
  const ready = EMAIL_SAMPLES["computer_ready-ai.en"] as Extract<EmailTemplate, { kind: "computer_ready" }>;
  // The onboarding's own (`PRESET_LOOK` in the web and phone apps).
  const tycho = { color: "indigo", eyes: "round", accessory: "dish" };
  const alya = { color: "green", eyes: "wide", accessory: "moon" };
  const lyra = { color: "rose", eyes: "dots", accessory: "rocket" };
  const argo = { color: "amber", eyes: "round", accessory: "beacon" };
  const orbis = (...names: string[]) => names.map((n) => `orbi-${n}-v1.png 56×56`);
  // Indigo, green, rose and amber: Orion, Lyra, Nova and Nova in gold.
  const ONBOARDING = orbis("orion", "lyra", "nova", "gold");
  const plain = (...colors: string[]) => colors.map((color) => ({ color, eyes: "round", accessory: "none" }));
  /** The card's top before the headline, the hero left out. */
  const top = (t: EmailTemplate) => {
    const { html } = renderEmail(t, art);
    return html.slice(html.indexOf('<td class="pad"'), html.indexOf("<h1 "));
  };
  /** The pictures over the headline, in order: file, size and alt text. */
  const scene = (t: EmailTemplate) =>
    [
      ...top(t).matchAll(
        /<img (?:class="[^"]*" )?src="https:\/\/x\.test\/email\/([^"]+)" width="(\d+)" height="(\d+)" alt="([^"]*)"/g,
      ),
    ].map(([, file, width, height, alt = ""]) => `${file} ${width}×${height} ${alt}`.trim());
  const shown = (crew: typeof ready.crew) => scene({ ...ready, crew }).filter((p) => p.startsWith("orbi-"));
  /** The chip under the crew: its light's colour and its words. */
  const chip = (t: EmailTemplate) => {
    const m = /<span style="color:(#[0-9a-f]{6})">&#9679;<\/span>&nbsp; ([^<]*)<\/td>/.exec(top(t));
    return m ? `${m[1]} ${m[2]?.replaceAll("&#39;", "'")}` : null;
  };

  test("the computer ready email: the workspace's painted Orbis in the night panel over the horizon, and its computer on", () => {
    expect(scene({ ...ready, crew: plain("teal", "sky", "violet") })).toEqual([
      ...orbis("kepler", "argo", "vega"),
      "horizon-v1.jpg 486×44",
    ]);
    expect(chip(ready)).toBe("#5fc48a Your agents' computer");
    expect(chip({ ...ready, locale: "pt-BR" })).toBe("#5fc48a O computador dos seus agentes");
    // The night with the stars where pictures are linked, before the headline.
    const { html } = renderEmail(ready, art);
    expect(html).toContain("background-image:url('https://x.test/email/stars-dark-v1.png')");
    expect(html.indexOf('class="sky"')).toBeLessThan(html.indexOf("<h1 "));
  });

  test("at most four agents; none, or a job queued before pictures: the onboarding's own; an unknown colour is sky", () => {
    expect(shown(plain("sky", "teal", "rose", "green", "amber", "violet"))).toEqual(
      orbis("argo", "kepler", "nova", "lyra"),
    );
    expect(shown([])).toEqual(ONBOARDING);
    expect(shown(undefined)).toEqual(ONBOARDING);
    expect(shown([{ color: "mauve" }, {}])).toEqual(orbis("argo", "argo"));
    // A colour of one's own picks its painting by hue, as the app does; grey is Cosmo.
    expect(shown([{ color: "#e0457b" }, { color: "#808080" }])).toEqual(orbis("nova", "cosmo"));
  });

  test("every look is its colour's painting, at its own height in the arc", () => {
    expect(shown([tycho, alya, lyra, argo])).toEqual(ONBOARDING);
    const stage = top({ ...ready, crew: [tycho, ...plain("indigo")] });
    expect(stage).toContain(
      '<td valign="bottom" style="padding:0 5px 12px"><img src="https://x.test/email/orbi-orion-v1.png" width="56" height="56" alt=""',
    );
    expect(stage).toContain(
      '<td valign="bottom" style="padding:0 5px 0px"><img src="https://x.test/email/orbi-orion-v1.png"',
    );
  });

  test("the welcome emails show the workspace's agents; the computer and surface emails add their chip; the others show none", () => {
    const withCrew: Record<string, string[]> = {
      "invitation.en": orbis("argo", "vega", "kepler"),
      "invitation-starts.en": orbis("gold", "argo"),
      "invitation.pt-BR": ONBOARDING,
      "early_access.en": ONBOARDING,
      "early_access_allowed.en": ONBOARDING,
      "join_answer-joined.en": orbis("cosmo", "nova"),
      "join_answer-invited.en": ONBOARDING,
      "plan_waiting.pt-BR": ONBOARDING,
      "plan_waiting-picked.en": ONBOARDING,
      "plan_waiting-picked-later.pt-BR": ONBOARDING,
    };
    for (const [id, sample] of Object.entries(EMAIL_SAMPLES)) {
      const crew = scene(sample).filter((p) => p.startsWith("orbi-"));
      const expected =
        id.startsWith("computer_ready") || id.startsWith("surface_")
          ? expect.arrayContaining([expect.stringMatching(/^orbi-/)])
          : (withCrew[id] ?? (id.startsWith("early_access") ? ONBOARDING : []));
      expect({ id, crew }).toEqual({ id, crew: expected });
      expect({ id, chip: chip(sample) !== null }).toEqual({
        id,
        chip: id.startsWith("computer_ready") || id.startsWith("surface_"),
      });
    }
  });

  test("the surface emails: the assistant between two Orbis, the phone's chip on when linked and off when unlinked", () => {
    const linked = EMAIL_SAMPLES["surface_linked.en"] as Extract<EmailTemplate, { kind: "surface_linked" }>;
    const unlinked = EMAIL_SAMPLES["surface_unlinked.en"] as Extract<EmailTemplate, { kind: "surface_unlinked" }>;
    expect(scene(linked).filter((p) => p.startsWith("orbi-"))).toEqual(orbis("orion", "kepler", "nova"));
    expect(chip(linked)).toBe("#5fc48a Your assistant, now on your phone too");
    expect(chip(unlinked)).toBe("#71716c Your assistant, no longer on your phone");
    expect(chip({ ...linked, locale: "pt-BR" })).toBe("#5fc48a Seu assistente, agora também no seu celular");
    // A look of its own: its colour's painting.
    expect(scene({ ...unlinked, assistant: { color: "violet", eyes: "wide" } })[1]).toBe("orbi-vega-v1.png 56×56");
    for (const t of [linked, unlinked]) expect(renderEmail(t, art).text).not.toContain(".png");
  });

  test("the assistant drawn whole is the workspace assistant's default look", () => {
    expect(ASSISTANT_LOOK).toEqual(RIGHT_HAND_DEFAULTS.appearance);
  });

  test("the crew's night panel keeps its markup", () => {
    const { html } = renderEmail({ ...ready, crew: plain("teal") }, art);
    expect(html.slice(html.indexOf('<td class="pad"'), html.indexOf("<h1 "))).toMatchSnapshot();
  });

  test("the plain-text part is the same words, with no picture in it", () => {
    const { text } = renderEmail(ready, art);
    expect(text.startsWith("Your agents' computer is ready\n\n")).toBe(true);
    expect(text).not.toContain(".png");
  });

  test("a picture's agents are the workspace's oldest four, each with its look, the archived left out", async () => {
    f = await setup();
    const at = (minute: number) => new Date(Date.UTC(2026, 9, 1, 12, minute));
    // The fixture's agent starts on the default look (ADR 0270): its face is sky.
    await f.db
      .update(schema.agents)
      .set({ createdAt: at(5) })
      .where(eq(schema.agents.id, f.agent.id));
    const agent = (name: string, minute: number, appearance: typeof tycho, archived = false) => ({
      orgId: f.org.id,
      name,
      handle: name.toLowerCase(),
      model: "claude-sonnet-5-5",
      appearance,
      createdAt: at(minute),
      archivedAt: archived ? at(30) : null,
    });
    await f.db
      .insert(schema.agents)
      .values([
        agent("Lyra", 3, lyra),
        agent("Tycho", 1, tycho),
        agent("Gone", 0, argo, true),
        agent("Alya", 2, alya),
        agent("Argo", 9, argo),
      ]);
    expect(await emailCrew(f.db, f.org.id)).toEqual([
      tycho,
      alya,
      lyra,
      { color: "sky", eyes: "round", accessory: "none" },
    ]);
  });

  test("the surface emails' assistant: the workspace's own look, none without one", async () => {
    f = await setup({ rightHand: true });
    expect(await emailAssistant(f.db, f.org.id)).toEqual(ASSISTANT_LOOK);
    expect(await emailAssistant(f.db, null)).toBeUndefined();
  });
});

describe("where the pictures come from", () => {
  test("every picture an email names is listed, and the web app has each one", () => {
    expect(EMAIL_PICTURES).toContain("icon-v3.png");
    // The drawn faces, computer and phones of the earlier looks stay served for the emails already sent, unnamed.
    expect(EMAIL_PICTURES).not.toContain("server.png");
    for (const file of EMAIL_PICTURES)
      expect({ file, there: existsSync(join(WEB_DIR, "email", file)) }).toEqual({ file, there: true });
    for (const sample of Object.values(EMAIL_SAMPLES))
      for (const [, file = ""] of renderEmail(sample, art).html.matchAll(/src="https:\/\/x\.test\/email\/([^"]+)"/g))
        expect(EMAIL_PICTURES).toContain(file);
  });

  test("attached: the computer ready email carries the horizon and each painting it shows once, and no stars", async () => {
    const attached = await emailArtFor("http://localhost:3000", WEB_DIR, "auto");
    const ready = EMAIL_SAMPLES["computer_ready-ai.en"] as Extract<EmailTemplate, { kind: "computer_ready" }>;
    const lyra = { color: "rose", eyes: "dots", accessory: "rocket" };
    const teal = { color: "teal", eyes: "round", accessory: "none" };
    const { html, inline } = renderEmail({ ...ready, crew: [lyra, lyra, teal, { color: "rose" }] }, attached);
    expect(html).toContain('src="cid:horizon-v1@orbitteam.io"');
    expect(html).toContain('src="cid:orbi-nova-v1@orbitteam.io"');
    // A background can't be attached: the night keeps its colour alone.
    expect(html).not.toContain("stars-");
    expect(inline.map((p) => p.filename)).toEqual([
      "icon-v3.png",
      "horizon-v1.jpg",
      "orbi-kepler-v1.png",
      "orbi-nova-v1.png",
    ]);
  });

  test("linked from this server's /email/, with the web font", () => {
    const { html, inline } = renderEmail(EMAIL_SAMPLES["verify_email.en"] as EmailTemplate, art);
    expect(html).toContain('src="https://x.test/email/icon-v3.png"');
    expect(html).toContain("src:url('https://x.test/email/geist-latin.woff2')");
    expect(html).toContain('<a href="https://x.test" target="_blank"');
    expect(inline).toEqual([]);
  });

  test("every email loads the app's face from this server alone, in a rule classic Outlook never reads", async () => {
    const attached = await emailArtFor("http://localhost:3000", WEB_DIR, "auto");
    // With the pictures attached nothing is fetched, the face included: no reader could reach that address.
    for (const [from, a] of [
      ["https://x.test", art],
      [null, attached],
    ] as const) {
      const { html } = renderEmail(EMAIL_SAMPLES["verify_email.en"] as EmailTemplate, a);
      const faces = [...html.matchAll(/@font-face\{[^}]*\}/g)].map((m) => m[0]);
      expect(faces.map((f) => /url\('([^']+)'\)/.exec(f)?.[1])).toEqual(
        from
          ? [
              `${from}/email/geist-latin.woff2`,
              `${from}/email/unbounded-latin.woff2`,
              `${from}/email/unbounded-latin-ext.woff2`,
              `${from}/email/unbounded-cyrillic.woff2`,
            ]
          : [],
      );
      if (from) {
        expect(faces[0]).toBe(
          `@font-face{font-family:'Geist';font-style:normal;font-weight:100 900;font-display:swap;size-adjust:98%;src:url('${from}/email/geist-latin.woff2') format('woff2')}`,
        );
        // The headline's display face, each subset fetched only for the characters of its range.
        for (const face of faces.slice(1))
          expect(face).toMatch(/^@font-face\{font-family:'Unbounded';.*;unicode-range:U\+/);
      }
      // Every URL a mail app may fetch is this server's: no font host, no other company.
      const fetched = [...html.matchAll(/(?:src="|url\(')(https?:\/\/[^"')]+)/g)].map(
        (m) => new URL(m[1] ?? "").origin,
      );
      expect(new Set(fetched)).toEqual(new Set(from ? [from] : []));
      // Its own style block, inside the comment classic Outlook skips. The face is the stack's first font, and
      // classic Outlook is told its own.
      if (from) expect(html).toContain(`<!--[if !mso]><!--><style>${faces.join("")}</style><!--<![endif]-->`);
      expect(html).toContain(
        "font-family:'Unbounded','Geist',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,'Hiragino Sans','PingFang SC','Microsoft YaHei','Apple SD Gothic Neo','Malgun Gothic',sans-serif",
      );
      expect(html).toContain(
        "font-family:'Geist',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,'Hiragino Sans','PingFang SC','Microsoft YaHei','Apple SD Gothic Neo','Malgun Gothic',sans-serif",
      );
      expect(html).toContain("<!--[if mso]>");
      expect(html).toMatch(/<!--\[if mso\]>.*font-family:'Segoe UI',Arial,sans-serif!important.*<!\[endif\]-->/);
    }
  });

  test("attached: each message carries only the pictures its HTML names", async () => {
    const attached = await emailArtFor("http://localhost:3000", WEB_DIR, "auto");
    expect(attached.base).toBeNull();
    const { html, inline } = renderEmail(
      {
        kind: "approval_digest",
        locale: "en",
        orgName: "Acme",
        items: [{ agentName: "Lyra", agentColor: "rose", title: "Deploy", ageHours: 5 }],
        url: "http://localhost:3000/org/o/approvals?open=a",
      },
      attached,
    );
    expect(html).toContain('src="cid:icon-v3@orbitteam.io"');
    expect(inline.map((p) => p.filename)).toEqual(["icon-v3.png", "horizon-v1.jpg", "orbi-nova-v1.png"]);
    expect(inline[0]).toMatchObject({ cid: "icon-v3@orbitteam.io", contentType: "image/png" });
    expect([...(inline[1]?.content ?? []).slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(inline[1]).toMatchObject({ cid: "horizon-v1@orbitteam.io", contentType: "image/jpeg" });
    expect([...(inline[0]?.content ?? []).slice(1, 4)].map((c) => String.fromCharCode(c)).join("")).toBe("PNG");
  });

  test("EMAIL_ART=attach on a public host; auto attaches for a private, CGNAT or privately resolving one", async () => {
    const publicDns = async () => ["93.184.216.34"];
    const at = (url: string, mode: "auto" | "attach", resolveTo = publicDns) =>
      emailArtFor(url, WEB_DIR, mode, resolveTo).then((a) => a.base);
    expect(await at("https://chat.acme.com", "auto")).toBe("https://chat.acme.com/email/");
    expect(await at("https://chat.acme.com", "attach")).toBeNull();
    expect(await at("http://localhost:3000", "auto")).toBeNull();
    expect(await at("https://100.101.102.103", "auto")).toBeNull();
    expect(await at("https://orbit.tail1234.ts.net", "auto", async () => ["100.64.1.2"])).toBeNull();
    expect(await at("https://chat.acme.internal", "auto")).toBeNull();
    expect(await at("https://10-0-0-5.sslip.io", "auto", async () => ["10.0.0.5"])).toBeNull();
    // A server without the web app's pictures keeps them linked.
    expect((await emailArtFor("http://localhost:3000", "/nonexistent", "auto")).base).toBe(
      "http://localhost:3000/email/",
    );
  });

  test("says why they're attached: asked, a private host, or a host that didn't resolve", async () => {
    const why = (url: string, mode: "auto" | "attach", resolveTo: () => Promise<string[]>) =>
      emailArtFor(url, WEB_DIR, mode, resolveTo).then((a) => a.attached);
    const publicDns = async () => ["93.184.216.34"];
    expect(await why("https://chat.acme.com", "auto", publicDns)).toBeUndefined();
    expect(await why("https://chat.acme.com", "attach", publicDns)).toBe("attach");
    expect(await why("http://localhost:3000", "auto", publicDns)).toBe("blocked");
    expect(await why("https://chat.acme.com", "auto", () => Promise.reject(new Error("ENOTFOUND")))).toBe(
      "unreachable",
    );
  });
});

describe("jobs queued before this look", () => {
  test("old payloads, with no language or new fields, still render (in English, every language's fallback)", () => {
    const e = renderEmail({ kind: "verify_email", url: "u" });
    expect(e.subject).toBe("Confirm your email for Orbit");
    expect(e.html).toContain('<html lang="en"');
    const old: EmailTemplate[] = [
      { kind: "invitation", orgName: "Acme", inviterName: "", url: "https://x/invite/t", role: "member" },
      { kind: "budget", level: "warning", agentName: "Alya", orgName: "Acme", percent: 80.4, url: "u" },
      {
        kind: "approval_digest",
        orgName: "Acme",
        items: [
          { agentName: "Alya", title: "Merge PR #42", ageHours: 5 },
          { agentName: "", title: "Deploy", ageHours: 0.2 },
        ],
        url: "u",
      },
      { kind: "invite_request", orgName: "Acme", email: "", url: "u" },
    ];
    for (const t of old) {
      const r = renderEmail(t, art);
      expect(`${r.subject}${r.html}${r.text}`).not.toMatch(/undefined|null|\{\w+\}/);
    }
    const [invitation, budget, digest] = old.map((t) => renderEmail(t, art).text);
    expect(invitation).toContain("You can join Acme as a member.");
    // A percentage only: owners who aren't admins never see money.
    expect(budget).toContain("Used 80% of this month's budget · Acme");
    expect(budget).not.toContain("$");
    expect(digest).toContain(`Alya · Merge PR #42 · 5\u00a0h\u00a0ago`);
    expect(digest).toContain(`An agent · Deploy · 1\u00a0h\u00a0ago`);
    // No `afterHours`: the footer stops after its first sentence.
    expect(digest).toContain("You got this email because you can approve these requests in Acme.\n");
  });
});

describe("outbox delivery", () => {
  test("queued once per key, sent by the job with the key as idempotency key; permanent errors don't retry", async () => {
    f = await setup();
    const sender = createFakeEmailSender();
    const handlers = createJobHandlers({ ...f.jobDeps, email: sender });
    const input = {
      orgId: f.org.id,
      key: "k1",
      to: ["a@example.com"],
      template: { kind: "verify_email" as const, url: "u" },
    };
    await queueEmail(f.db, input);
    await queueEmail(f.db, input);
    await queueEmail(f.db, { ...input, orgId: null, key: "k2" });
    await drainOutbox(f.db, handlers);
    expect(sender.sent.map((m) => m.idempotencyKey).sort()).toEqual(["k1", "k2"]);
    const failing = { id: "x", delivers: true, send: async () => Promise.reject(new EmailError("bad", false, 422)) };
    await expect(sendQueuedEmail(failing, { key: "k", to: ["a@b.c"], template: input.template })).rejects.toThrow(
      "bad",
    );
  });

  test("unsuppress: lifted first and logged; a provider with no such list just sends, and the reset's account says how it went", async () => {
    f = await setup();
    const email = "ana.lima@example.com";
    await f.db.update(schema.users).set({ email }).where(eq(schema.users.id, f.owner.id));
    const job = {
      id: crypto.randomUUID(),
      orgId: null,
      payload: { key: "k", to: [email], template: { kind: "password_reset", url: "u" }, unsuppress: true },
    };
    const undelivered = async () =>
      (await f.db.select().from(schema.users).where(eq(schema.users.id, f.owner.id)))[0]?.emailUndelivered;
    const sender = createFakeEmailSender();
    sender.refused.set(email, "rejected");
    const said: unknown[] = [];
    const log = { info: (_: string, data?: Record<string, unknown>) => said.push(data) };
    await expect(deliverQueuedEmail(f.db, sender, job, art, log)).rejects.toThrow("refused");
    expect(said).toEqual([{ jobId: job.id, kind: "password_reset", lifted: false }]);
    expect(await undelivered()).toBe("rejected");

    const plain = { id: "smtp", delivers: true, send: async () => ({ id: "m1" }) };
    await deliverQueuedEmail(f.db, plain, job, art, log);
    expect(said.length).toBe(1);
    expect(await undelivered()).toBeNull();

    // A provider that won't lift it (403) still gets the email, whose refusal marks the account; a 5xx retries.
    const refusing = createFakeEmailSender();
    refusing.refused.set(email, "suppressed");
    refusing.removeSuppression = async () => {
      throw new EmailError("forbidden", false, 403);
    };
    await expect(deliverQueuedEmail(f.db, refusing, job, art, log)).rejects.toThrow("refused");
    expect(said.at(-1)).toEqual({ jobId: job.id, kind: "password_reset", lifted: "refused 403" });
    expect(await undelivered()).toBe("suppressed");
    refusing.removeSuppression = async () => {
      throw new EmailError("down", true, 503);
    };
    await expect(deliverQueuedEmail(f.db, refusing, job, art, log)).rejects.toThrow("down");
  });

  test("a job queued with a template since removed sends nothing", async () => {
    const sender = createFakeEmailSender();
    const template = { kind: "computer_down", locale: "en", name: "pc", url: "u" } as unknown as EmailTemplate;
    await sendQueuedEmail(sender, { key: "k", to: ["a@b.c"], template }, art);
    expect(sender.sent).toEqual([]);
  });

  test("attached pictures go with the message as inline parts", async () => {
    const sender = createFakeEmailSender();
    const attached: EmailArt = await emailArtFor("http://localhost:3000", WEB_DIR, "attach");
    await sendQueuedEmail(sender, { key: "k", to: ["a@b.c"], template: EMAIL_SAMPLES["verify_email.en"] }, attached);
    expect(sender.sent[0]?.inline?.map((p) => p.cid)).toEqual(["icon-v3@orbitteam.io", "horizon-v1@orbitteam.io"]);
    await sendQueuedEmail(sender, { key: "k2", to: ["a@b.c"], template: EMAIL_SAMPLES["verify_email.en"] }, art);
    expect(sender.sent[1]).not.toHaveProperty("inline");
  });

  test("budget email once per agent, month and level, with the agent's face and its budget's address", async () => {
    f = await setup();
    await f.db
      .update(schema.agents)
      .set({ appearance: { color: "rose", eyes: "round", accessory: "none" } })
      .where(eq(schema.agents.id, f.agent.id));
    const e = { agent: { ...f.agent }, level: "warning" as const, spentNanoUsd: 8e9, budgetNanoUsd: 10e9 };
    await queueBudgetEmail(f.db, "https://chat.example.com", e);
    await queueBudgetEmail(f.db, "https://chat.example.com", e);
    const jobs = (await f.db.select().from(schema.outbox)).filter((j) => j.kind === "email.send");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.payload).toMatchObject({
      template: {
        kind: "budget",
        agentColor: "rose",
        url: `https://chat.example.com/org/${f.org.id}/agents/${f.agent.id}?tab=settings&sec=budget`,
      },
    });
  });

  test("approval digest: one email per person told for requests waiting too long, never twice, opening a lone request", async () => {
    const gh = fakeGithub();
    f = await setup({
      toolSources: [gh.source],
      reply: () => ({
        chunks: [],
        toolUses: [
          {
            name: "github_merge_pr",
            input: { repo: "a/b", pr: 1, why: "CI passed and the review is done: merging ships the fix today." },
          },
        ],
      }),
    });
    await grantScopes(f.db, f.org.id, f.agent.id, ALL_GITHUB_SCOPES);
    await addMember(f.db, f.org.id, "admin", "bianca");
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "@deimos merge",
    });
    await drainOutbox(f.db, f.handlers);
    const later = new Date(Date.now() + 5 * 3600_000);
    expect(await queueApprovalDigests(f.db, "https://x", 4)).toBe(0);
    // The agent's responsável (the owner), not every admin (`notifiedIds`).
    expect(await queueApprovalDigests(f.db, "https://x", 4, later)).toBe(1);
    expect(await queueApprovalDigests(f.db, "https://x", 4, later)).toBe(0);
    const [approval] = await f.db.select().from(schema.approvals);
    const digests = (await f.db.select().from(schema.outbox)).filter(
      (j) => j.kind === "email.send" && JSON.stringify(j.payload).includes("approval_digest"),
    );
    expect(digests).toHaveLength(1);
    for (const d of digests) {
      expect(d.payload).toMatchObject({
        template: { url: `https://x/org/${f.org.id}/approvals?open=${approval?.id}`, afterHours: 4 },
      });
    }
  });

  test("invitation: what it gives, named, a list cut at five places; an owner's stays an owner's (ADR 0184)", () => {
    const base = EMAIL_SAMPLES["invitation-starts.en"] as Extract<EmailTemplate, { kind: "invitation" }>;
    const said = (t: Partial<typeof base>, locale: "en" | "pt-BR" = "pt-BR") =>
      renderEmail({ ...base, ...t, locale }, art).text.replace(/\s+/g, " ");
    expect(said({})).toContain("como Suporte. Você já entra em #suporte e #chamados-urgentes. Vai trabalhar com Max.");
    expect(said({}, "en")).toContain(
      "as Suporte. You'll start in #suporte and #chamados-urgentes. You'll work with Max.",
    );
    // Only agents, or nothing past #general and the right hand: no line at all.
    expect(said({ channels: [] })).toContain("como Suporte. Vai trabalhar com Max.");
    expect(said({ channels: [], agents: [] })).not.toContain("Você já entra");
    const channels = Array.from({ length: 7 }, (_, i) => `canal-${i + 1}`);
    expect(said({ channels, roles: ["Suporte", "Financeiro"] })).toContain(
      "como Suporte e Financeiro. Você já entra em #canal-1, #canal-2, #canal-3, #canal-4 e mais 3.",
    );
    expect(said({ channels }, "en")).toContain("#canal-1, #canal-2, #canal-3, #canal-4, and 3 more.");
    expect(said({ role: "owner" })).toContain("como dono.");
  });

  test("invitation: the inviter's address goes in the body, so the invitee can judge who sent it", async () => {
    f = await setup();
    // The fixture's addresses end in a random hex suffix, which typed-text masking hides whenever it has 7 digits in a row.
    const inviterEmail = "ana.lima@example.com";
    await f.db.update(schema.users).set({ email: inviterEmail }).where(eq(schema.users.id, f.owner.id));
    await queueInvitationEmail(f.db, {
      orgId: f.org.id,
      // An id, as the function reads the invitation's note and expiry (none here: no note, keyed by the link).
      invitationId: crypto.randomUUID(),
      email: "new@example.com",
      role: "member",
      url: "https://x/invite/abcdefghijklmnop",
      inviterId: f.owner.id,
      secret: "test-secret",
    });
    const [job] = (await f.db.select().from(schema.outbox)).filter((j) => j.kind === "email.send");
    // The workspace's agents for its picture: the fixture's one, with no look (its face is sky).
    expect(job?.payload).toMatchObject({ template: { kind: "invitation", inviterEmail, crew: [{}] } });
    const payload = job?.payload as { template: EmailTemplate } | undefined;
    const text = payload ? renderEmail(payload.template, art).text : "";
    expect(text).toContain(`(${inviterEmail.replace(/([.@])/g, `$1${BREAK}`)}) compartilhou o acesso à equipe`);
  });
});

describe("a first agent from the person's own AI (ADR 0264)", () => {
  const sample = (id: string) => EMAIL_SAMPLES[id] as EmailTemplate;

  test("a team's invitation says joining starts with their own agent; a personal one doesn't", () => {
    expect(renderEmail(sample("invitation.en"), art).text).toContain(
      "When you join, you create your own agent: your AI finds the task that takes most of your time and proposes an agent for it.",
    );
    expect(renderEmail(sample("invitation.pt-BR"), art).text).toContain(
      "Ao entrar, você cria o seu agente: a sua IA acha a tarefa que mais toma o seu tempo e propõe um agente para ela.",
    );
    const personal = renderEmail({ ...sample("invitation.en"), personal: true } as EmailTemplate, art).text;
    expect(personal).not.toContain("When you join");
  });

  test("the plan-waiting emails speak of the agent it proposed: ready first, then its first day's deliveries", () => {
    const first = renderEmail(sample("plan_waiting-picked.en"), art);
    expect(first.subject).toBe("Your first agent is ready and waiting for you");
    expect(first.text).toContain(
      "Your Claude found where to start: Ida, for billing, with 2 deliveries ready for today. All that's left is to hire.",
    );
    const later = renderEmail(sample("plan_waiting-picked-later.pt-BR"), art);
    expect(later.subject).toBe("As 2 primeiras entregas ainda não começaram");
    expect(later.text).toContain("O que o Cosmo entrega no primeiro dia na Padaria Souza:");
    expect(later.text).toContain("A lista de quem está atrasado");
    expect(later.text).toContain("Contratando hoje, o Cosmo começa hoje.");
    // A name read as feminine agrees, a role that reads as a name keeps its capital, an AI nobody knows is "your AI".
    const alya = renderEmail(
      {
        ...sample("plan_waiting-picked.en"),
        locale: "pt-BR",
        picked: { agentName: "Alya", role: "SEO", today: [] },
      } as EmailTemplate,
      art,
    );
    expect(alya.text).toContain("A sua IA achou por onde começar: a Alya, para SEO. Só falta contratar.");
    const none = renderEmail(
      {
        ...sample("plan_waiting-picked-later.pt-BR"),
        picked: { agentName: "Alya", role: "SEO", today: [], later: true },
      } as EmailTemplate,
      art,
    );
    expect(none.subject).toBe("O seu primeiro agente ainda não começou");
    expect(none.text).toContain("A Alya ainda espera o plano da Padaria Souza para começar.");
  });
});
