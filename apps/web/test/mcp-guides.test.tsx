import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { openStore } from "./catalog";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));
const change = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));
const selectGuide = async (name: string) => {
  const field = screen().getByRole("combobox", { name: "Endereços oficiais (opcional)" });
  field.focus();
  await act(async () => fireEvent.keyDown(field, { key: "Enter" }));
  await click(screen().getByRole("option", { name }));
  await settle(2);
};

async function open() {
  const api = createFakeApi(seedState({ connections: [] }));
  const discovery: string[] = [];
  const connections: unknown[] = [];
  const read = api.customConnectors.ownClient;
  api.customConnectors.ownClient = async (orgId, url) => {
    discovery.push(url);
    return read(orgId, url);
  };
  api.customConnectors.connect = async (_, input) => {
    connections.push(input);
    return { status: "needs_key", reason: "not_approved" };
  };
  await renderApp(`/org/${ORG_ID}/settings/connectors`, { api });
  await settle(8);
  const store = await openStore();
  await click(within(store).getByRole("button", { name: "Conectar pelo endereço" }));
  await settle(2);
  const dialog = screen().getByRole("dialog", { name: "Conectar servidor MCP" });
  const fields = within(dialog);
  const address = fields.getByLabelText("Endereço do servidor MCP") as HTMLInputElement;
  const label = fields.getByLabelText("Nome") as HTMLInputElement;
  return { dialog, fields, address, label, discovery, connections };
}

test("official addresses fill only the custom form, including each Vanta region, with no discovery or sign-in", async () => {
  const { fields, address, label, discovery, connections } = await open();
  for (const [name, url, hint] of [
    ["Power BI (Fabric IQ)", "https://fabriciq.svc.cloud.microsoft/v1/mcp/fabriciq", "Item.Read.All"],
    ["BigQuery", "https://bigquery.googleapis.com/mcp", "MCP Tool User"],
    ["SharePoint (Work IQ)", "https://workiq.svc.cloud.microsoft/mcp", "WorkIQ.Read"],
    ["Vanta (US)", "https://mcp.vanta.com/mcp", "região"],
    ["Vanta (EU)", "https://mcp.eu.vanta.com/mcp", "região"],
    ["Vanta (AU)", "https://mcp.aus.vanta.com/mcp", "região"],
  ] as const) {
    await selectGuide(name);
    expect(address.value).toBe(url);
    expect(label.value).toBe(name);
    expect(fields.getByRole("status").textContent).toContain(hint);
    expect(fields.getByRole("link", { name: "Ver requisitos" }).getAttribute("href")).toStartWith("https://");
  }
  expect(discovery).toEqual([]);
  expect(connections).toEqual([]);
  await change(label, "Auditoria");
  await change(address, "https://mcp.aus.vanta.com/mcp/other");
  expect(label.value).toBe("Auditoria");
  expect(fields.queryByRole("link", { name: "Ver requisitos" })).toBeNull();
});

test("a guided OAuth setup drops manual credentials and still requires a registered client", async () => {
  const { dialog, fields, connections, discovery } = await open();
  await change(dialog.querySelector("#cflow-key") as Element, "manual-test-value");
  await selectGuide("BigQuery");
  expect(dialog.querySelector("#cflow-key")).toBeNull();
  await click(fields.getByRole("button", { name: "Conectar" }));
  await settle(6);
  expect(connections).toHaveLength(1);
  expect(connections[0]).toMatchObject({ serverUrl: "https://bigquery.googleapis.com/mcp", label: "BigQuery" });
  expect((connections[0] as { apiKey?: string }).apiKey).toBeUndefined();
  expect((connections[0] as { headers?: unknown }).headers).toBeUndefined();
  expect(discovery).toEqual(["https://bigquery.googleapis.com/mcp"]);
  await change(fields.getByLabelText("ID do cliente"), "example-client");
  await selectGuide("SharePoint (Work IQ)");
  expect(fields.queryByLabelText("ID do cliente")).toBeNull();
  expect(discovery).toHaveLength(1);
  await selectGuide("Outro endereço");
  expect((dialog.querySelector("#cflow-key") as HTMLInputElement).value).toBe("");
});
