import { mcpGuide } from "@cyryx-orbit/adapters/mcp-guides";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

// Microsoft documents this version header on every Work IQ request, including initialize.
// https://learn.microsoft.com/en-us/microsoft-365/copilot/extensibility/work-iq/real-time-transcripts
export const WORK_IQ_VERSION = "2025-06-18";
export const isWorkIq = (address: string) => mcpGuide(address)?.service === "workiq";

/** The SDK normally offers its newest version without a header until the server negotiates one. */
class WorkIqTransport extends StreamableHTTPClientTransport {
  override send(...[message, options]: Parameters<StreamableHTTPClientTransport["send"]>) {
    if (!Array.isArray(message) && "method" in message && message.method === "initialize") {
      this.setProtocolVersion(WORK_IQ_VERSION);
      return super.send({ ...message, params: { ...message.params, protocolVersion: WORK_IQ_VERSION } }, options);
    }
    return super.send(message, options);
  }
}

export const mcpHttpTransport = (address: string) =>
  isWorkIq(address) ? WorkIqTransport : StreamableHTTPClientTransport;
