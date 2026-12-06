import { describe, expect, test } from "bun:test";
import type { AgentGroup, TeamAgent } from "../src/api/types";
import {
  chartByPerson,
  filterTeam,
  lineSize,
  lineTop,
  mapColumns,
  mayReportTo,
  noSectorsCopy,
  reportsOf,
  reportsTo,
  sectorGap,
  sectorLineChanges,
  sectorReach,
  sectorSupervisor,
  sharedSupervisor,
  sortTeam,
  supervisorOf,
  supervisors,
} from "../src/lib/team-views";

const agent = (id: string, over: Partial<TeamAgent> = {}): TeamAgent => ({
  id,
  name: id,
  handle: id.toLowerCase(),
  role: "",
  appearance: null,
  ownerUserId: null,
  capabilities: [],
  busy: false,
  canTalk: true,
  channelIds: [],
  ...over,
});
const alya = agent("Alya", { role: "Dev", ownerUserId: "u-lukas", channelIds: ["c-eng"], busy: true });
const kai = agent("Kai", { role: "Revisor", channelIds: ["c-eng", "c-ops"] });
const milo = agent("Milo", { role: "Financeiro", ownerUserId: "u-amara" });
const kepler = agent("Kepler");
const eng: AgentGroup = { id: "g-eng", name: "Engenharia", agentIds: ["Kai", "Alya"], leadUserId: "u-lukas" };
const members = new Set(["u-lukas", "u-amara"]);

describe("Equipe's views (ADR 0148)", () => {
  test("an empty Setores offers the first one only to who can create it", () => {
    expect(noSectorsCopy(true).title).toBe("team.sectors.emptyTitle");
    expect(noSectorsCopy(false).text).toBe("team.sectors.emptyViewer");
  });

  test("the list: a filter, then a search by name, role or a channel's name", () => {
    const names = (list: TeamAgent[]) => list.map((a) => a.name);
    const all = [alya, kai, milo];
    const base = { q: "", meId: "u-amara", channelName: (id: string) => ({ "c-eng": "engenharia" })[id] };
    expect(names(filterTeam(all, { ...base, filter: "mine" }))).toEqual(["Milo"]);
    expect(names(filterTeam(all, { ...base, filter: "working" }))).toEqual(["Alya"]);
    expect(names(filterTeam(all, { ...base, filter: "noOwner" }))).toEqual(["Kai"]);
    expect(names(filterTeam(all, { ...base, filter: "waiting", waitingIds: new Set(["Kai"]) }))).toEqual(["Kai"]);
    expect(names(filterTeam(all, { ...base, filter: "all", q: "ENGEN" }))).toEqual(["Alya", "Kai"]);
    expect(names(filterTeam(all, { ...base, filter: "all", q: "finan" }))).toEqual(["Milo"]);
  });

  test("sorting by a column puts the empty ones last either way", () => {
    const names = {
      sector: (id: string) => (eng.agentIds.includes(id) ? "Engenharia" : ""),
      owner: (id: string | null) => id ?? "",
    };
    expect(sortTeam([milo, kai, alya], "name", false, names).map((a) => a.name)).toEqual(["Alya", "Kai", "Milo"]);
    expect(sortTeam([milo, kai, alya], "sector", true, names).map((a) => a.name)).toEqual(["Alya", "Kai", "Milo"]);
    expect(sortTeam([kai, milo, alya], "owner", false, names).map((a) => a.name)).toEqual(["Milo", "Alya", "Kai"]);
  });

  test("the org chart: under the owner, else the setor's lead, else nobody; the right hand on its own", () => {
    expect(reportsTo(kai, [eng], members)).toBe("u-lukas");
    // A lead who left the workspace leads nobody.
    expect(reportsTo(kai, [eng], new Set(["u-amara"]))).toBeNull();
    const cols = chartByPerson([alya, kai, milo, kepler], [eng], members, (a) => a.id === "Kepler");
    expect(cols.map((c) => [c.personId, c.agents.map((a) => a.name)])).toEqual([
      ["u-lukas", ["Alya", "Kai"]],
      ["u-amara", ["Milo"]],
    ]);
    expect(chartByPerson([kai], [], members).map((c) => c.personId)).toEqual([null]);
  });

  test("a role that answers for agents (ADR 0085, addendum of 2026-11-21): its own column, mine when I hold it", () => {
    const ops = agent("Ops", { ownerRoleId: "r-tech" });
    expect(reportsTo(ops, [eng], members)).toBe("role:r-tech");
    const cols = chartByPerson([alya, ops, milo], [eng], members);
    expect(cols.map((c) => [c.personId, c.roleId, c.agents.map((a) => a.name)])).toEqual([
      ["u-lukas", null, ["Alya"]],
      [null, "r-tech", ["Ops"]],
      ["u-amara", null, ["Milo"]],
    ]);
    const names = (list: TeamAgent[]) => list.map((a) => a.name);
    const base = { q: "", meId: "u-amara" };
    expect(names(filterTeam([ops, milo, kai], { ...base, filter: "mine", myRoleIds: ["r-tech"] }))).toEqual([
      "Ops",
      "Milo",
    ]);
    expect(names(filterTeam([ops, milo, kai], { ...base, filter: "mine" }))).toEqual(["Milo"]);
    expect(names(filterTeam([ops, milo, kai], { ...base, filter: "noOwner" }))).toEqual(["Kai"]);
  });

  test("the map: a column per channel in the sidebar's order, an agent in each of its channels, none last", () => {
    const cols = mapColumns([alya, kai, milo, kepler], ["c-ops", "c-eng", "c-empty"], (a) => a.id === "Kepler");
    expect(cols.map((c) => [c.channelId, c.agents.map((a) => a.name)])).toEqual([
      ["c-ops", ["Kai"]],
      ["c-eng", ["Alya", "Kai"]],
      [null, ["Milo"]],
    ]);
    // A channel I don't see doesn't place an agent.
    expect(mapColumns([kai], ["c-eng"]).map((c) => c.channelId)).toEqual(["c-eng"]);
    expect(mapColumns([agent("X", { channelIds: ["c-secret"] })], ["c-eng"]).map((c) => c.channelId)).toEqual([null]);
  });

  test("a setor's people, channels and what it is missing", () => {
    expect(sectorReach({ ...eng, backupUserId: "u-amara" }, [alya, kai, milo])).toEqual({
      agents: [kai, alya],
      people: ["u-lukas", "u-amara"],
      channelIds: ["c-eng", "c-ops"],
    });
    expect(sectorGap({ ...eng, leadUserId: null })).toBe("noLead");
    expect(sectorGap(eng)).toBe("noBackup");
    expect(sectorGap({ ...eng, backupUserId: "u-amara" })).toBeNull();
  });
});

describe("Responde a (ADR 0148 addendum)", () => {
  const nyx = agent("Nyx", { ownerUserId: "u-amara" });
  const bea = agent("Bea", { reportsToAgentId: "Nyx", ownerUserId: "u-lukas" });
  const cid = agent("Cid", { reportsToAgentId: "Bea" });
  const dan = agent("Dan", { reportsToAgentId: "Nyx" });
  const team = [nyx, bea, cid, dan, kai];
  const sales: AgentGroup = { id: "g-sales", name: "Vendas", agentIds: ["Bea", "Dan", "Kai"] };

  test("the org chart: a supervisor in its person's column with its line under it, counted", () => {
    const columns = chartByPerson(team, [], members);
    expect(columns.map((c) => c.personId)).toEqual(["u-amara", null]);
    const [amara] = columns;
    // Bea's owner is Lukas, but she reports to Nyx: she sits under her.
    expect(amara?.agents.map((a) => a.id)).toEqual(["Nyx", "Bea", "Cid", "Dan"]);
    expect(amara?.nodes.map((n) => n.agent.id)).toEqual(["Nyx"]);
    const top = amara?.nodes[0];
    expect(top?.reports.map((r) => r.agent.id)).toEqual(["Bea", "Dan"]);
    expect(top?.reports[0]?.reports.map((r) => r.agent.id)).toEqual(["Cid"]);
    expect(top && lineSize(top)).toBe(3);
    expect(reportsTo(cid, [], members, team)).toBe("u-amara");
    expect(lineTop(cid, team).id).toBe("Nyx");
    expect(supervisorOf(cid, team)?.id).toBe("Bea");
    expect(reportsOf("Nyx", team).map((a) => a.id)).toEqual(["Bea", "Dan"]);
  });

  test("lines that loop in storage still draw each agent once", () => {
    const a = agent("A", { reportsToAgentId: "B" });
    const b = agent("B", { reportsToAgentId: "A" });
    const columns = chartByPerson([a, b], [], members);
    expect(columns.flatMap((c) => c.agents.map((x) => x.id)).sort()).toEqual(["A", "B"]);
    const drawn = (n: { agent: TeamAgent; reports: unknown[] }): string[] => [
      n.agent.id,
      ...(n.reports as (typeof n)[]).flatMap(drawn),
    ];
    expect(columns.flatMap((c) => c.nodes.flatMap(drawn)).sort()).toEqual(["A", "B"]);
  });

  test("the map's band and a column's face", () => {
    expect(supervisors(team).map((a) => a.id)).toEqual(["Nyx", "Bea"]);
    expect(sharedSupervisor([bea, dan], team)?.id).toBe("Nyx");
    expect(sharedSupervisor([bea, kai], team)).toBeNull();
    expect(sharedSupervisor([kai], team)).toBeNull();
  });

  test("a setor's supervisor, who is off it, and the changes that set or clear it", () => {
    expect(sectorSupervisor(sales, team)).toEqual({ supervisor: nyx, off: [kai] });
    expect(sectorSupervisor(eng, team)).toBeNull();
    expect(sectorLineChanges(sales, team, "Nyx")).toEqual([{ agentId: "Kai", reportsToAgentId: "Nyx" }]);
    // The supervisor itself is left as it is.
    expect(sectorLineChanges(sales, team, "Bea")).toEqual([
      { agentId: "Dan", reportsToAgentId: "Bea" },
      { agentId: "Kai", reportsToAgentId: "Bea" },
    ]);
    expect(sectorLineChanges(sales, team, null, "Nyx")).toEqual([
      { agentId: "Bea", reportsToAgentId: null },
      { agentId: "Dan", reportsToAgentId: null },
    ]);
  });

  test("who an agent may report to: not itself, not below itself, at most 3 agents top to bottom", () => {
    expect(mayReportTo(team, "Kai", "Kai")).toBe(false);
    expect(mayReportTo(team, "Nyx", "Cid")).toBe(false);
    expect(mayReportTo(team, "Kai", "Bea")).toBe(true);
    // Nyx, Bea, Cid, Kai: four.
    expect(mayReportTo(team, "Kai", "Cid")).toBe(false);
    // Bea's line (Bea, Cid) under Kai: Kai, Bea, Cid.
    expect(mayReportTo(team, "Bea", "Kai")).toBe(true);
    expect(mayReportTo([...team, agent("Eli")], "Nyx", "Eli")).toBe(false);
  });
});
