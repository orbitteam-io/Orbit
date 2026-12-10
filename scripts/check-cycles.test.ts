import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { modulesInCycles, runtimeImports } from "./check-cycles";

function tree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "cycles-"));
  for (const [name, text] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  }
  return dir;
}

describe("runtimeImports", () => {
  test("keeps value imports and re-exports, drops type-only ones and packages", () => {
    const found = runtimeImports(`
      import { a } from "./a";
      import type { B } from "./b";
      import { type C, type D } from "./c";
      import { type E, f } from "./e";
      export { g } from "./g";
      export type { H } from "./h";
      export * from "./i";
      import "./side";
      import { z } from "zod";
      // import { gone } from "./comment";
      const lazy = () => import("./lazy");
    `);
    expect(found).toEqual(["./a", "./e", "./g", "./i", "./side"]);
  });
});

describe("modulesInCycles", () => {
  test("finds the modules of a loop and nothing else", () => {
    const dir = tree({
      "a.ts": `import { b } from "./b";\nexport const a = 1;`,
      "b.ts": `import { a } from "./a";\nexport const b = 2;`,
      "c.ts": `import { a } from "./a";`,
      "dir/index.ts": `import { c } from "../c";`,
    });
    expect(modulesInCycles(dir).map((p) => p.split("/").pop())).toEqual(["a.ts", "b.ts"]);
  });

  test("a type-only back edge makes no loop", () => {
    const dir = tree({
      "a.ts": `import { b } from "./b";\nexport type A = 1;`,
      "b.ts": `import type { A } from "./a";\nexport const b = 2;`,
    });
    expect(modulesInCycles(dir)).toEqual([]);
  });

  test("a loop through a folder's index counts", () => {
    const dir = tree({
      "a.ts": `import { x } from "./x";`,
      "x/index.ts": `export { a } from "../a";`,
    });
    expect(modulesInCycles(dir)).toHaveLength(2);
  });
});
