/**
 * Standalone dining preview. Reuses the production panel and domain with an in-memory
 * request port and a single shared fictional inventory, independent of any installation.
 * Run bun scripts/dining-offline.ts <path-to-new.html>.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dir, "..");
const source = (relative: string) => resolve(root, relative);
const read = (path: string) => readFile(source(path), "utf8");
const embedded = async (path: string) => (await readFile(source(path))).toString("base64");
export async function buildDiningHtml(desk = false) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: [desk ? "scripts/desk-offline-app.tsx" : "scripts/dining-offline-app.tsx"],
    outdir: "offline",
    write: false,
    bundle: true,
    platform: "browser",
    target: "es2022",
    format: "iife",
    jsx: "automatic",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    legalComments: "none",
    alias: {
      "node:crypto": source("scripts/dining-offline-crypto.ts"),
      "@cyryx-orbit/engine": source("packages/engine/src/errors.ts"),
      "@cyryx-orbit/client/lib/dining": source("packages/client/src/lib/dining.ts"),
    },
    plugins: [
      {
        name: "dining-in-memory",
        setup(builder) {
          builder.onResolve({ filter: /^\/logo-mark\.png$/ }, () => ({ path: "/logo-mark.png", external: true }));
          builder.onResolve({ filter: /^\.\/request$/ }, (args) => {
            if (args.resolveDir === source("apps/web/src/features/master"))
              return { path: source(desk ? "scripts/desk-offline-request.ts" : "scripts/dining-offline-request.ts") };
          });
          builder.onLoad({ filter: /[\\/]Dining\.tsx$/ }, async (args) => {
            if (args.path !== source("apps/web/src/features/master/Dining.tsx")) return;
            const code = await readFile(args.path, "utf8");
            return {
              loader: "tsx",
              contents: code
                .replaceAll("na minha agenda do Orbit", "na agenda local de teste")
                .replaceAll("na sua agenda do Orbit", "na agenda local de teste")
                .replaceAll("Adicionar teste privado à agenda do Orbit", "Adicionar à agenda local"),
            };
          });
        },
      },
    ],
  });
  const js = result.outputFiles.find((o) => o.path.endsWith(".js"))?.text;
  const css = result.outputFiles
    .find((o) => o.path.endsWith(".css"))
    ?.text.replace(/url\(["']?\/logo-mark\.png["']?\)/g, "none");
  if (!js || !css || /\bfetch\s*\(|XMLHttpRequest|WebSocket\(/.test(js)) throw new Error("Offline compilation failed");
  const script = js.replace(/<\/script/gi, "<\\/script");
  const sha = createHash("sha256").update(script).digest("base64");
  const mark = await embedded("apps/web/public/logo-mark.png");
  const font = await embedded("apps/web/public/fonts/geist-latin.woff2");
  const acknowledgements = await Promise.all(
    ["react", "react-dom", "scheduler", "@noble/hashes"].map(
      async (dep) => dep + "\n" + (await read("node_modules/" + dep + "/LICENSE")),
    ),
  );
  acknowledgements.push(await read("apps/web/public/fonts/OFL-geist.txt"));
  const credits = acknowledgements.join("\n").replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${sha}'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'">
<title>Orbit Labs · Reservas de mesa · Simulação offline</title>
<link rel="icon" href="data:image/png;base64,${mark}">
<style>@font-face{font-family:Geist;src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:100 900;font-display:swap}:root{--logo:url(data:image/png;base64,${mark})}${css}</style>
</head>
<body>
<div id="orbit"><p style="padding:32px">Abra este arquivo em um navegador com JavaScript habilitado para usar a simulação offline do Orbit.</p></div>
<template id="credits"><pre>${credits}</pre></template>
<script>${script}</script>
</body>
</html>`;
  return desk ? html.replace(/<title>.*?<\/title>/, "<title>Orbit | Orbis e Computer Use</title>") : html;
}
if (import.meta.main) {
  const path = process.argv[2];
  if (!path?.endsWith(".html")) throw new Error("Specify a destination ending in .html");
  await writeFile(resolve(path), await buildDiningHtml(process.argv.includes("--desk")), { flag: "wx" });
  console.log("Wrote " + resolve(path));
}
