/**
 * Published remote MCP addresses for manual setup, not verified one-click presets.
 * A successful initialize/tools/list alone does not establish a signed-in account.
 * Keep this module browser-safe: the web form and the engine use the same exact addresses.
 */
export const MCP_GUIDES = [
  {
    label: "Power BI (Fabric IQ)",
    url: "https://fabriciq.svc.cloud.microsoft/v1/mcp/fabriciq",
    docs: "https://learn.microsoft.com/en-us/fabric/iq/connectors/fabric-iq-mcp",
    service: "fabric",
  },
  {
    label: "BigQuery",
    url: "https://bigquery.googleapis.com/mcp",
    docs: "https://docs.cloud.google.com/bigquery/docs/use-bigquery-mcp",
    service: "bigquery",
  },
  {
    label: "SharePoint (Work IQ)",
    url: "https://workiq.svc.cloud.microsoft/mcp",
    docs: "https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/sharepoint-iq",
    service: "workiq",
  },
  ...[
    { label: "Vanta (US)", url: "https://mcp.vanta.com/mcp" },
    { label: "Vanta (EU)", url: "https://mcp.eu.vanta.com/mcp" },
    { label: "Vanta (AU)", url: "https://mcp.aus.vanta.com/mcp" },
  ].map((region) => ({
    ...region,
    docs: "https://help.vanta.com/en/articles/14094979-connecting-to-vanta-mcp",
    service: "vanta" as const,
  })),
] as const;

export type McpGuide = (typeof MCP_GUIDES)[number];

export function mcpGuide(url: string): McpGuide | undefined {
  return MCP_GUIDES.find((guide) => guide.url === url);
}
