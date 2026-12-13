/**
 * Offline qualification inventory. A recorded run is evidence for exactly one cell, never release authorization.
 * No marketplace pages, provider endpoints, or proof URLs are fetched. See --help and the synthetic batch test.
 */
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

export const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
type Obj = Record<string, unknown>;
function obj(v: unknown): Obj {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Expected a JSON object");
  return v as Obj;
}
function label(v: unknown, key: string) {
  if (typeof v !== "string" || !v.trim() || v.length > 180 || /[\p{Cf}\p{Cc}]/u.test(v))
    throw new Error(`Invalid ${key}`);
  return v.trim();
}
const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

// Fail closed on broken rows: a misplaced quote must not shift a reference into a result column.
function csv(text: string) {
  const output: string[][] = [];
  let row: string[] = [],
    value = "",
    quote = false,
    closed = false;
  const source = `${text.replace(/^\uFEFF/, "")}\n`;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch !== '"') value += ch;
      else if (source[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quote = false;
        closed = true;
      }
    } else if (ch === "," || ch === "\n" || ch === "\r") {
      row.push(value);
      closed = false;
      value = "";
      if (ch !== ",") {
        if (row.length > 1 || row[0] !== "") output.push(row);
        row = [];
        if (ch === "\r" && source[i + 1] === "\n") i++;
      }
    } else if (closed) throw new Error("Invalid CSV after closing quote");
    else if (ch === '"') {
      if (value) throw new Error("Invalid CSV quote");
      quote = true;
    } else value += ch;
  }
  if (quote) throw new Error("Unclosed CSV quote");
  const head = output.shift()?.map(norm);
  if (!head?.length || new Set(head).size !== head.length || !output.length)
    throw new Error("Empty CSV or duplicate column");
  return output.map((r, idx) => {
    if (r.length !== head.length) throw new Error(`Malformed row ${idx + 2}`);
    return (key: string) => {
      const cell = r[head.indexOf(key)];
      if (!cell?.trim()) throw new Error(`Missing column or value ${key}`);
      return cell.trim();
    };
  });
}

export function cell(value: unknown) {
  const s = String(value ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
  const protect = /^[\s]*[=+\-@＝＋－＠]/u.test(s);
  return `"${protect ? "'" : ""}${s.replaceAll('"', '""')}"`;
}

type Item = {
  id: string;
  type: string;
  name: string;
  category: string;
  story: string;
  test: string;
  url: string;
  service: string;
  ref: string;
};
const dims = ["capability", "region", "supplier", "plan", "platform", "version", "access"] as const;
type Filters = Partial<Record<(typeof dims)[number], string>>;
const identity = ["id", "caseId", ...dims];
function scopeOf(raw: Obj) {
  const scope = Object.fromEntries(identity.map((k) => [k, label(raw[k], k)])) as Record<
    "id" | "caseId" | keyof Filters,
    string
  >;
  if (!/^C(?:0[1-9]|[1-7][0-9]|80)$/.test(scope.capability)) throw new Error("Capability must be C01 through C80");
  if (dims.some((k) => /^(?:any|all|unknown|tbd|n\/a|todos)$/i.test(scope[k]) || /[*?@]/.test(scope[k])))
    throw new Error("Expected one explicit scope per test");
  return scope;
}

function evidence(input: Obj, scope: ReturnType<typeof scopeOf>, sourceHash: string, root: string) {
  if (input.sourceHash !== undefined && input.sourceHash !== sourceHash) throw new Error("Manifest test changed");
  const file = label(input.file, "file");
  if (!/^[a-zA-Z0-9_-][\w.-]*\.json$/.test(file)) throw new Error("Proof must be a local JSON filename");
  const path = join(root, file);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 1024 * 1024 || dirname(realpathSync(path)) !== root)
    throw new Error("Invalid proof path");
  const bytes = readFileSync(path);
  if (digest(bytes) !== input.sha256) throw new Error("SHA-256 mismatch");
  const proof = obj(JSON.parse(bytes.toString("utf8")));
  const actual = scopeOf(obj(proof.scope));
  if (
    identity.some((key) => actual[key as keyof typeof scope] !== scope[key as keyof typeof scope]) ||
    proof.sourceHash !== sourceHash
  )
    throw new Error("Proof scope or test changed");
  if (
    !["sandbox", "production", "synthetic", "local"].includes(String(proof.environment)) ||
    typeof proof.environment !== "string"
  )
    throw new Error("Unknown environment");
  if (typeof proof.costUsd !== "number" || !Number.isFinite(proof.costUsd) || proof.costUsd < 0)
    throw new Error("Missing cost");
  const trace = label(proof.trace, "trace");
  if (!/^[\w.-]+$/.test(trace)) throw new Error("Expected pseudonymous trace ID");
  if (norm(label(proof.workspace, "workspace")) === norm(label(proof.otherWorkspace, "other workspace")))
    throw new Error("Need two distinct workspaces");
  const expected = ["authorized", "isolated", "result-verified"];
  if (scope.access === "playbook") expected.push("clean-install", "synthetic-input", "access-denied");
  if (scope.access === "read" || scope.access === "write") expected.push("read", "expired", "revoked");
  if (scope.access === "write") expected.push("write", "receipt-verified");
  const checks = obj(proof.checks);
  const missing = expected.filter((key) => checks[key] !== true);
  if (missing.length) throw new Error(`Missing checks ${missing.join(", ")}`);
  return { file, trace, environment: proof.environment, costUsd: proof.costUsd, sha256: String(input.sha256) };
}

export function qualify(
  catalog: string,
  acceptance: string,
  manifest: unknown = {},
  directory = ".",
  filters: Filters = {},
) {
  const batch = obj(manifest);
  const serviceMap = obj(batch.services ?? {});
  const entries = batch.entries ?? [];
  if (!Array.isArray(entries)) throw new Error("entries must be an array");
  const source = new Map<string, Item>();
  const add = (item: Omit<Item, "ref">, pattern: RegExp) => {
    if (!pattern.test(item.id) || source.has(item.id)) throw new Error(`Invalid or duplicate ID ${item.id}`);
    source.set(item.id, { ...item, ref: digest(JSON.stringify(item)) });
  };
  for (const r of csv(catalog)) {
    const id = r("id"),
      type = r("tipo");
    if (!["bot", "conector", "plugin"].includes(norm(type))) throw new Error("Unknown item type");
    const url = r("ficha oficial");
    if (!url.startsWith("https://")) throw new Error("Official URL required");
    const service = Object.hasOwn(serviceMap, id) ? label(serviceMap[id], "service") : url;
    add(
      {
        id,
        type,
        name: r("nome"),
        category: r("categorias visiveis"),
        story: r("historia de referencia"),
        test: r("ensaio minimo"),
        url,
        service,
      },
      /^R\d{3,}$/,
    );
  }
  const catalogCount = source.size;
  for (const id of Object.keys(serviceMap)) if (!source.has(id)) throw new Error(`Unknown service reference ${id}`);
  for (const r of csv(acceptance)) {
    const id = r("id");
    add(
      {
        id,
        type: "Acceptance",
        name: r("ensaio"),
        category: "Acceptance",
        story: r("historias"),
        test: r("prova esperada"),
        url: "",
        service: id,
      },
      /^AT-\d{3,}$/,
    );
  }
  const root = realpathSync(directory);
  const exact = new Set<string>();
  const assessed = entries.map((value: unknown) => {
    const e = obj(value),
      scope = scopeOf(e);
    const item = source.get(scope.id),
      test = source.get(scope.caseId);
    if (!item || !test || test.type !== "Acceptance") throw new Error("Unknown item or acceptance ID");
    const access =
      norm(item.type) === "bot" ? ["playbook"] : item.type === "Acceptance" ? ["scenario"] : ["read", "write"];
    if (!access.includes(scope.access)) throw new Error(`Incompatible access for ${scope.id}`);
    const linked =
      item.type === "Acceptance"
        ? item.id === test.id
        : test.story.split(/\s+/).some((story) => story === "E11" || story === item.story);
    if (!linked) throw new Error("Unrelated acceptance test");
    const key = JSON.stringify(scope);
    if (exact.has(key)) throw new Error("Duplicate scope. Resolve the conflicting results before reporting.");
    exact.add(key);
    const reviewer = label(e.reviewer, "reviewer"),
      date = label(e.date, "date");
    if (
      !/^[\w.-]+$/.test(reviewer) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date ||
      Date.parse(date) > Date.now()
    )
      throw new Error("Expected reviewer alias and past or current ISO date");
    const minutes = e.minutes;
    if (typeof minutes !== "number" || !Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1000000)
      throw new Error("Invalid elapsed minutes");
    const base = { ...item, ...scope, caseRef: test.ref, reviewer, date, minutes };
    if (e.result !== "pass") {
      if (e.result !== "failed" && e.result !== "blocked" && e.result !== "outside-scope")
        throw new Error("Unknown result");
      return { ...base, status: e.result as string, reason: label(e.reason, "reason") };
    }
    try {
      const proof = evidence(e, scope, digest(`${item.ref}:${test.ref}`), root);
      return { ...base, ...proof, status: proof.environment === "synthetic" ? "synthetic" : "documented", reason: "" };
    } catch (err) {
      return {
        ...base,
        status: "unverified",
        reason:
          err instanceof Error && !("code" in err) && !(err instanceof SyntaxError)
            ? err.message
            : "Proof unavailable or malformed",
      };
    }
  });
  const selected = assessed.filter((row) => dims.every((k) => filters[k] === undefined || row[k] === filters[k]));
  const present = new Set(selected.map((r) => r.id));
  const remaining = [...source.values()]
    .filter((i) => !present.has(i.id))
    .map((i) => ({ ...i, status: "pending", reason: "No scoped evidence" }));
  const rows = [...selected, ...remaining];
  const goods = selected.filter((r) => r.status === "documented");
  const items = [...source.values()].filter((i) => i.type !== "Acceptance");
  const services = new Set(items.map((i) => i.service));
  const candidates = new Map<string, string[]>();
  for (const i of items) {
    const k = norm(i.name);
    const ids = candidates.get(k) ?? [];
    ids.push(i.id);
    candidates.set(k, ids);
  }
  // Estimate one further scoped test per unverified listing. Different listings of a service still need separate proof.
  const estimate = (field: "type" | "category") =>
    [...new Set(items.map((i) => i[field]))].map((group) => {
      const measured = new Map<string, number>();
      for (const row of goods)
        if (row.type !== "Acceptance" && row[field] === group)
          measured.set(row.id, (measured.get(row.id) ?? 0) + row.minutes);
      const minutes = [...measured.values()].sort((a, b) => a - b);
      const n = minutes.length;
      const median = n ? ((minutes[Math.ceil(n / 2) - 1] ?? 0) + (minutes[Math.floor(n / 2)] ?? 0)) / 2 : null;
      const unverified = items.filter((i) => i[field] === group && !measured.has(i.id)).length;
      return {
        [field]: group,
        samples: n,
        medianMinutes: median,
        unverified,
        remainingMinutes: median === null ? null : median * unverified,
      };
    });
  const statuses: Record<string, number> = {};
  for (const row of rows) statuses[row.status] = (statuses[row.status] ?? 0) + 1;
  return {
    catalogCount,
    caseCount: source.size - catalogCount,
    uniqueServices: services.size,
    possibleAliases: [...candidates.values()].filter((ids) => ids.length > 1),
    filters,
    statuses,
    estimates: estimate("type"),
    byCategory: estimate("category"),
    batchEvidenceComplete: assessed.length > 0 && assessed.every((row) => row.status === "documented"),
    observedMinutes: selected.reduce((s, r) => s + r.minutes, 0),
    documentedCells: goods.length,
    warning:
      "Evidence completeness only. No launch authorization. Missing samples mean unknown effort. Estimates exclude additional versions and retests.",
    rows,
  };
}

const columns = [
  "id",
  "type",
  "name",
  "category",
  "story",
  "test",
  "ref",
  "url",
  "service",
  "caseId",
  "caseRef",
  ...dims,
  "status",
  "environment",
  "trace",
  "file",
  "sha256",
  "reviewer",
  "date",
  "minutes",
  "costUsd",
  "reason",
];
export function matrixCsv(rows: object[]) {
  return `${[columns, ...rows.map((row) => columns.map((k) => (row as Obj)[k]))].map((values) => values.map(cell).join(",")).join("\r\n")}\r\n`;
}

const help = `bun scripts/pilot-qualification.ts --catalog Catalogo-793.csv --acceptance Registro-de-aceite-125.csv
  [--batch evidence/batch.json] [--out fresh-directory] [--capability C64] [--region US]
  [--supplier provider] [--plan Crew] [--platform Windows] [--version revision] [--access read]

Reports pending listings and acceptance scenarios even without a batch. Optional filters are exact.
--out creates a new directory with the matrix, provenance and an unfilled 10-item starter batch.
Replace every placeholder and use distinct pseudonymous workspace IDs. Never include personal data.
Use a separate entry per scope. 'pass' requires a matching local proof and SHA-256.
Other allowed results are 'blocked', 'failed' and 'outside-scope', each with a reason.
Proof scope must exactly mirror the row. Its sourceHash is sha256(item.ref + ":" + case.ref).
Use --access scenario and matching id and caseId for a standalone acceptance test.
Pass reviewed aliases as services, e.g. {"R001":"service-1","R002":"service-1"}. Evidence stays separate.
No evidence grants release approval. See scripts/pilot-qualification.test.ts for an executable example.`;

export function cli(args: string[]) {
  const { values: v } = parseArgs({
    args,
    strict: true,
    options: {
      catalog: { type: "string" },
      acceptance: { type: "string" },
      batch: { type: "string" },
      out: { type: "string" },
      help: { type: "boolean" },
      capability: { type: "string" },
      region: { type: "string" },
      supplier: { type: "string" },
      plan: { type: "string" },
      platform: { type: "string" },
      version: { type: "string" },
      access: { type: "string" },
    },
  });
  if (v.help) {
    console.log(help);
    return;
  }
  if (!v.catalog || !v.acceptance) throw new Error(help);
  const filters: Filters = {};
  for (const k of dims) if (v[k] !== undefined) filters[k] = label(v[k], k);
  const catalog = readFileSync(v.catalog),
    acceptance = readFileSync(v.acceptance),
    batch = v.batch ? readFileSync(v.batch) : null;
  const parsed = batch ? JSON.parse(batch.toString("utf8").replace(/^\uFEFF/, "")) : {};
  const result = qualify(
    catalog.toString("utf8"),
    acceptance.toString("utf8"),
    parsed,
    v.batch ? dirname(resolve(v.batch)) : ".",
    filters,
  );
  const { rows, byCategory, ...summary } = result;
  if (v.out) {
    const data = matrixCsv(rows);
    const provenance = {
      catalog: digest(catalog),
      acceptance: digest(acceptance),
      batch: batch ? digest(batch) : null,
      matrix: digest(data),
    };
    const dir = resolve(v.out);
    mkdirSync(dir);
    const put = (name: string, json: unknown) =>
      writeFileSync(join(dir, name), `${JSON.stringify(json, null, 2)}\n`, { flag: "wx" });
    writeFileSync(join(dir, "matrix.csv"), data, { flag: "wx" });
    put("qualification.json", { ...result, byCategory, sha256: provenance });
    const test = rows.find((i) => i.id === "AT-125");
    if (test) {
      const examples = ["Bot", "Conector", "Plugin"].flatMap((type, i) => {
        const list = rows.filter((r) => r.type === type && r.status === "pending");
        const seen = new Set<string>();
        const first = list.filter((r) => {
          if (seen.has(r.category)) return false;
          seen.add(r.category);
          return true;
        });
        return [...new Set([...first, ...list])].slice(0, i === 1 ? 4 : 3);
      });
      const entries = examples.map((r) => ({
        id: r.id,
        caseId: test.id,
        capability: "C64",
        access: r.type === "Bot" ? "playbook" : "read",
        supplier: "",
        region: "",
        platform: "",
        plan: "",
        version: "",
        date: "",
        reviewer: "",
        minutes: null,
        result: "blocked",
        reason: "",
        file: `${r.id}.json`,
        sha256: "",
        sourceHash: digest(`${r.ref}:${test.ref}`),
      }));
      put("starter.json", { services: obj(parsed).services ?? {}, entries });
      const first = entries[0];
      if (first)
        put("example-proof.json", {
          scope: Object.fromEntries(identity.map((k) => [k, (first as Obj)[k]])),
          sourceHash: first.sourceHash,
          environment: "synthetic",
          trace: "",
          workspace: "",
          otherWorkspace: "",
          costUsd: null,
          checks: {
            authorized: false,
            isolated: false,
            "result-verified": false,
            read: false,
            expired: false,
            revoked: false,
            write: false,
            "receipt-verified": false,
            "clean-install": false,
            "synthetic-input": false,
            "access-denied": false,
          },
        });
    }
  }
  console.log(JSON.stringify(summary, null, 2));
}

if (import.meta.main) {
  try {
    cli(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof SyntaxError ? "Invalid JSON" : err instanceof Error ? err.message : "Invalid input");
    process.exitCode = 1;
  }
}
