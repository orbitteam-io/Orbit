import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cell, digest, matrixCsv, qualify } from "./pilot-qualification";

const items = Array.from({ length: 10 }, (_, index) => ({
  id: `R${String(index + 1).padStart(3, "0")}`,
  type: index < 3 ? "Bot" : index < 7 ? "Conector" : "Plugin",
  name:
    index === 0
      ? " =cmd(1)"
      : index === 1
        ? 'One "quoted", card'
        : index === 3 || index === 4
          ? "Same service"
          : `Item ${index}`,
}));
const catalog = [
  "ID,Tipo,Nome,Categorias visíveis,História de referência,Ensaio mínimo,Ficha oficial",
  ...items.map((i) =>
    [i.id, i.type, i.name, "Marketing", "E11", "Test\nscenario", `https://example.invalid/${i.id}`]
      .map((v) => `"${v.replaceAll('"', '""')}"`)
      .join(","),
  ),
].join("\r\n");
const acceptance =
  "ID,Histórias,Ensaio,Prova esperada\nAT-125,E11,Qualification,Two workspaces\nAT-114,Q04,Release,Review";
const inventory = qualify(catalog, acceptance);
const services = { R004: "example", R005: "example" };
const assigned = qualify(catalog, acceptance, { services });
const sourceHash = (id: string) =>
  digest(`${assigned.rows.find((r) => r.id === id)?.ref}:${inventory.rows.find((r) => r.id === "AT-125")?.ref}`);

test("ten synthetic listings isolate aliases, read/write scopes, tampering, denial, blocked cells and effort", () => {
  const dir = mkdtempSync(join(tmpdir(), "qualification-"));
  try {
    const entries = items.map(({ id, type }, n) => {
      const scope = {
        id,
        caseId: "AT-125",
        capability: "C64",
        platform: "Windows",
        region: n === 2 ? "BR" : "US",
        plan: "Crew",
        supplier: "Example",
        version: "test-1",
        access: type === "Bot" ? "playbook" : n === 6 ? "write" : "read",
      };
      const proof = {
        scope,
        sourceHash: sourceHash(id),
        trace: `run-${n}`,
        workspace: "example-A",
        otherWorkspace: n === 5 ? "example-A" : "example-B",
        environment: n === 8 ? "synthetic" : "sandbox",
        costUsd: 0,
        checks: {
          authorized: true,
          isolated: true,
          "result-verified": true,
          "clean-install": true,
          "synthetic-input": true,
          "access-denied": true,
          read: true,
          expired: true,
          revoked: true,
          write: true,
          "receipt-verified": false,
        },
      };
      const file = `${id}.json`,
        bytes = JSON.stringify(proof);
      writeFileSync(join(dir, file), bytes, { flag: "wx" });
      return {
        ...scope,
        file,
        sha256: n === 7 ? "a".repeat(64) : digest(bytes),
        reviewer: "qa",
        minutes: 10 * (n + 1),
        date: "2025-01-01",
        result: n === 4 ? "blocked" : n === 9 ? "outside-scope" : "pass",
        reason: " +Review",
      };
    });

    const batch = { services, entries };
    const r = qualify(catalog, acceptance, batch, dir);
    expect(r.catalogCount).toBe(10);
    expect(r.caseCount).toBe(2);
    expect(r.uniqueServices).toBe(9);
    expect(r.possibleAliases).toEqual([["R004", "R005"]]);
    expect(r.statuses).toEqual({
      pending: 2,
      documented: 4,
      blocked: 1,
      "outside-scope": 1,
      unverified: 3,
      synthetic: 1,
    });
    expect(r.observedMinutes).toBe(550);
    expect(r.batchEvidenceComplete).toBe(false);
    expect(r.byCategory[0]).toMatchObject({
      category: "Marketing",
      samples: 4,
      medianMinutes: 25,
      unverified: 6,
      remainingMinutes: 150,
    });
    expect(r.rows.find((row) => row.id === "R005")?.status).toBe("blocked");
    expect(r.rows.find((row) => row.id === "R007")?.reason).toContain("receipt-verified");
    expect(r.estimates.find((e) => e.type === "Conector")).toMatchObject({
      samples: 1,
      unverified: 3,
      medianMinutes: 40,
      remainingMinutes: 120,
    });
    expect(r.estimates.find((e) => e.type === "Plugin")?.remainingMinutes).toBeNull();
    expect(r.estimates.find((e) => e.type === "Bot")?.medianMinutes).toBe(20);
    expect(qualify(catalog, acceptance, batch, dir, { region: "BR" }).documentedCells).toBe(1);
    for (const filters of [
      { supplier: "Other" },
      { capability: "C02" },
      { platform: "Mac" },
      { plan: "Solo" },
      { version: "test-2" },
    ]) {
      expect(qualify(catalog, acceptance, batch, dir, filters).documentedCells).toBe(0);
    }
    const single = (patch: Record<string, unknown>) =>
      qualify(catalog, acceptance, { entries: [{ ...entries[0], ...patch }] }, dir);
    for (const patch of [
      { id: "R002" },
      { platform: "other" },
      { file: "../R001.json" },
      { file: "https://example.invalid" },
    ])
      expect(single(patch).statuses.unverified).toBe(1);
    expect(single({}).batchEvidenceComplete).toBe(true);
    expect(() => single({ region: "*" })).toThrow("explicit scope");
    expect(() => single({ capability: "C81" })).toThrow("Capability");
    expect(() => single({ id: "Same service" })).toThrow("Unknown item");
    expect(() => single({ caseId: "AT-114" })).toThrow("Unrelated");
    expect(() => single({ reviewer: "qa@example.invalid" })).toThrow("reviewer");
    expect(() => qualify(catalog, acceptance, { entries: [...entries, entries[0]] }, dir)).toThrow("Duplicate scope");
    expect(matrixCsv(r.rows)).toContain('"\'=cmd(1)"');
    expect(matrixCsv(r.rows)).toContain('"\'+Review"');
  } finally {
    for (const name of readdirSync(dir)) if (/^R\d{3}\.json$/.test(name)) unlinkSync(join(dir, name));
    rmdirSync(dir);
  }
});

test("CSV inputs preserve text, flag name collisions without merging and escape spreadsheet formulas", () => {
  expect(inventory.uniqueServices).toBe(10);
  expect(inventory.statuses).toEqual({ pending: 12 });
  expect(inventory.rows[1]?.name).toBe('One "quoted", card');
  expect(inventory.rows[0]?.test).toBe("Test\nscenario");
  for (const value of ["=X", " -1", "\t+SUM(1)", "\n@X", "\u200b＝X"]) expect(cell(value).startsWith("\"'")).toBe(true);
  expect(() => qualify(`${catalog}"`, acceptance)).toThrow();
  expect(() => qualify(catalog.replace("R002", "R001"), acceptance)).toThrow("duplicate");
});
