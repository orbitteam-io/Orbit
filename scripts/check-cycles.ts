/**
 * Fails when runtime import cycles grow. A cycle among modules makes their load order matter, hides which module
 * depends on which, and is what pushes code toward lazy `await import()`s. Some packages already hold cycles; this
 * check keeps each package's count of modules caught in one from growing past `cycles-baseline.json`, and asks for the
 * number to come down there when a change breaks some. `import type` and `export type` are left out: they vanish
 * when the code runs. Lazy `import()` calls are left out too: they don't run while a module loads.
 * Run in CI via `bun run check:cycles`; `--write` records the current counts as the baseline.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const BASELINE = join(import.meta.dir, "cycles-baseline.json");

/** The source folders checked, each on its own: a cycle only counts inside one of them. */
export const ROOTS = [
  "packages/engine/src",
  "packages/client/src",
  "packages/adapters/src",
  "apps/web/src",
  "apps/server/src",
];

const SOURCE = /\.(ts|tsx)$/;
const TEST = /\.(test|spec)\.tsx?$/;

function* files(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (SOURCE.test(entry) && !TEST.test(entry) && !entry.endsWith(".d.ts")) yield path;
  }
}

/** The relative specifiers a module imports or re-exports at load time. */
export function runtimeImports(source: string): string[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const found: string[] = [];
  const statement = /(?:^|[;\n])\s*(import|export)\s+(type\s+)?([\s\S]*?)\s*from\s*["']([^"']+)["']/g;
  for (const match of text.matchAll(statement)) {
    if (match[2]) continue;
    const clause = match[3] ?? "";
    // `import { type A, type B } from` brings nothing at run time either.
    const braces = /^\{([\s\S]*)\}$/.exec(clause.trim());
    if (braces?.[1]?.split(",").every((part) => !part.trim() || /^type\s/.test(part.trim()))) continue;
    found.push(match[4] ?? "");
  }
  for (const match of text.matchAll(/(?:^|[;\n])\s*import\s*["']([^"']+)["']/g)) found.push(match[1] ?? "");
  return found.filter((spec) => spec.startsWith("."));
}

function resolveSpec(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  for (const path of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(path) && statSync(path).isFile() && SOURCE.test(path)) return path;
  }
  const js = /\.js$/.test(base) ? base.replace(/\.js$/, ".ts") : null;
  return js && existsSync(js) ? js : null;
}

/** The modules of one folder that sit in a runtime cycle (Tarjan's strongly connected components), sorted. */
export function modulesInCycles(dir: string): string[] {
  const nodes = [...files(dir)];
  const inside = new Set(nodes);
  const edges = new Map<string, string[]>();
  for (const node of nodes) {
    const targets = runtimeImports(readFileSync(node, "utf8"))
      .map((spec) => resolveSpec(node, spec))
      .filter((path): path is string => path !== null && inside.has(path));
    edges.set(node, targets);
  }
  let index = 0;
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const caught: string[] = [];
  // Iterative, so a deep graph can't overflow the call stack.
  for (const start of nodes) {
    if (order.has(start)) continue;
    const work: [string, number][] = [[start, 0]];
    while (work.length) {
      const top = work[work.length - 1] as [string, number];
      const [node, next] = top;
      if (next === 0) {
        order.set(node, index);
        low.set(node, index);
        index++;
        stack.push(node);
        onStack.add(node);
      }
      const targets = edges.get(node) ?? [];
      if (next < targets.length) {
        top[1] = next + 1;
        const target = targets[next] as string;
        if (!order.has(target)) work.push([target, 0]);
        else if (onStack.has(target)) low.set(node, Math.min(low.get(node) as number, order.get(target) as number));
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent[0], Math.min(low.get(parent[0]) as number, low.get(node) as number));
      if (low.get(node) === order.get(node)) {
        const component: string[] = [];
        let member: string;
        do {
          member = stack.pop() as string;
          onStack.delete(member);
          component.push(member);
        } while (member !== node);
        const selfLoop = component.length === 1 && (edges.get(node) ?? []).includes(node);
        if (component.length > 1 || selfLoop) caught.push(...component);
      }
    }
  }
  return caught.map((path) => relative(ROOT, path)).sort();
}

if (import.meta.main) {
  const counts = Object.fromEntries(ROOTS.map((dir) => [dir, modulesInCycles(join(ROOT, dir)).length]));
  if (process.argv.includes("--write")) {
    writeFileSync(BASELINE, `${JSON.stringify(counts, null, 2)}\n`);
    console.log("cycles baseline written", counts);
    process.exit(0);
  }
  const baseline: Record<string, number> = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
  let failed = false;
  for (const dir of ROOTS) {
    const now = counts[dir] as number;
    const allowed = baseline[dir] ?? 0;
    if (now > allowed) {
      console.error(
        `${dir}: ${now} modules in import cycles, more than the ${allowed} allowed (scripts/cycles-baseline.json)`,
      );
      failed = true;
    } else if (now < allowed) {
      console.error(
        `${dir}: ${now} modules in import cycles, fewer than ${allowed}: lower it in scripts/cycles-baseline.json`,
      );
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log("cycles ok", counts);
}
