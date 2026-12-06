/**
 * Builds the extension into `dist/` (load it unpacked) and, with `--zip`, `orbit-extension.zip` for a store or a
 * person's own install. Not minified: a store reviewer reads the code as written.
 */

import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";

const root = join(import.meta.dir, "..");
const out = join(root, "dist");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(join(root, "public"), out, { recursive: true });

const built = await Bun.build({
  entrypoints: [join(root, "src/background.ts"), join(root, "src/panel.ts")],
  outdir: out,
  target: "browser",
  format: "esm",
  minify: false,
  splitting: false,
});
if (!built.success) {
  for (const log of built.logs) console.error(log);
  process.exit(1);
}

const pkg = (await Bun.file(join(root, "package.json")).json()) as { version: string };
const manifest = (await Bun.file(join(out, "manifest.json")).json()) as { version: string };
manifest.version = pkg.version;
await Bun.write(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

if (process.argv.includes("--zip")) {
  const zip = join(root, "orbit-extension.zip");
  await rm(zip, { force: true });
  await $`cd ${out} && zip -qr ${zip} .`;
  console.log(zip);
} else {
  console.log(out);
}
