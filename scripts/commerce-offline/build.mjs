/** Run with Node and the project dependencies. No server, credentials or network are needed. */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const join = (path) => resolve(here, path);

export async function offlineHtml() {
  const result = await build({
    absWorkingDir: root,
    entryPoints: [join("frame.tsx")],
    bundle: true,
    minify: true,
    platform: "browser",
    target: "es2022",
    format: "iife",
    jsx: "automatic",
    charset: "utf8",
    outdir: join("compiled"),
    write: false,
    metafile: true,
    inject: [join("crypto.ts")],
    define: { "process.env.NODE_ENV": '"production"', "Buffer.from": "demoBytes" },
    legalComments: "inline",
    plugins: [
      {
        name: "offline-local-only",
        setup(b) {
          b.onResolve({ filter: /^\.\/request$/ }, (args) =>
            args.importer.endsWith("Commerce.tsx") ? { path: join("session.ts") } : undefined,
          );
          b.onResolve({ filter: /^node:crypto$/ }, () => ({ path: join("crypto.ts") }));
          // Only the two generic error constructors are needed. The app and server modules stay out of this file.
          b.onResolve({ filter: /^@cyryx-orbit\/engine$/ }, () => ({ path: "errors", namespace: "sample" }));
          b.onLoad({ filter: /^errors$/, namespace: "sample" }, () => ({
            contents:
              "export class ConflictError extends Error {status=409} export class ValidationError extends Error {status=400}",
          }));
        },
      },
    ],
  });
  const inputs = Object.keys(result.metafile.inputs);
  if (
    !inputs.some((p) => p.endsWith("/master-commerce-domain.ts")) ||
    !inputs.some((p) => p.endsWith("/Commerce.tsx")) ||
    inputs.some((p) => p.endsWith("/master/request.ts"))
  )
    throw new Error("Unexpected simulation bundle");
  const script = result.outputFiles.find((f) => f.path.endsWith(".js")).text.replaceAll(/<\/script/gi, "<\\/script");
  const style =
    result.outputFiles.find((f) => f.path.endsWith(".css")).text + "\n" + (await readFile(join("frame.css"), "utf8"));
  if (/@import|url\(/i.test(style)) throw new Error("External stylesheet references are forbidden");
  const sha = createHash("sha256").update(script).digest("base64");
  const policy =
    "default-src 'none'; script-src 'sha256-" +
    sha +
    "'; connect-src 'none'; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const licenses = [];
  const packages = new Set(
    inputs
      .filter((p) => p.includes("node_modules/"))
      .map((p) => {
        const path = p.split("node_modules/").at(-1);
        return path
          .split("/")
          .slice(0, path.startsWith("@") ? 2 : 1)
          .join("/");
      }),
  );
  for (const name of packages) {
    for (const license of ["LICENSE", "LICENSE.md", "LICENSE.txt"]) {
      try {
        const body = await readFile(resolve(root, "node_modules", name, license), "utf8");
        licenses.push(name + "\n" + body.replaceAll("--", "- -"));
        break;
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
  }
  return (
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Orbit Labs · Viagens e compras</title><style>' +
    style +
    '</style></head><body><div id="app"><p>Orbit Labs · Simulação offline de viagens e compras</p><p>Se a simulação não aparecer, baixe este arquivo HTML e abra-o no Chrome ou no Edge, com JavaScript habilitado.</p></div><script>' +
    script +
    "</script><!--\n" +
    licenses.join("\n\n") +
    "\n--></body></html>"
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = resolve(process.argv[2] || "Orbit-Viagens.html");
  if (!file.endsWith(".html")) throw new Error("Choose an HTML output");
  const html = await offlineHtml();
  await writeFile(file, html, { encoding: "utf8" });
  console.log(file, Buffer.byteLength(html), "bytes");
}
