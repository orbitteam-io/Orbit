import type { ChromeHub, ChromeSocket } from "@cyryx-orbit/engine";
import { isExtensionOrigin } from "../routes/chrome";

/**
 * `GET /api/chrome/v1/socket`: Orbit's browser extension (ADR 0277 §4). Only an extension's origin; no cookie: its
 * first frame (`hello`) carries the link's token. Everything after the upgrade is the hub's.
 */
export interface ChromeSocketData {
  kind: "chrome";
  socket: ChromeSocket | null;
}

export const CHROME_SOCKET_PATH = "/api/chrome/v1/socket";

export function createChromeSockets(hub: ChromeHub) {
  return {
    path: CHROME_SOCKET_PATH,

    upgrade(req: Request, server: Bun.Server<ChromeSocketData>): Response | undefined {
      if (!isExtensionOrigin(req.headers.get("origin"))) {
        return new Response("Only Orbit's extension connects here", { status: 403 });
      }
      const data: ChromeSocketData = { kind: "chrome", socket: null };
      return server.upgrade(req, { data }) ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
    },

    open(ws: Bun.ServerWebSocket<ChromeSocketData>) {
      ws.data.socket = hub.open({
        send: (text) => void ws.send(text),
        close: (code, reason) => ws.close(code, reason),
      });
    },

    async message(ws: Bun.ServerWebSocket<ChromeSocketData>, raw: string | Buffer) {
      if (ws.data.socket) await hub.message(ws.data.socket, raw);
    },

    close(ws: Bun.ServerWebSocket<ChromeSocketData>) {
      if (ws.data.socket) hub.close(ws.data.socket);
    },
  };
}

export type ChromeSockets = ReturnType<typeof createChromeSockets>;
