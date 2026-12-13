/**
 * The few browser extension APIs this extension calls, typed by hand: the extension takes no type package so it
 * stays a plain build with no new dependency. Chromium's MV3 names (Edge, Brave, Opera, Vivaldi and Arc share them).
 */

declare namespace chrome {
  export interface Event<T extends (...args: never[]) => unknown> {
    addListener(cb: T): void;
    removeListener(cb: T): void;
  }

  export namespace runtime {
    interface Port {
      name: string;
      sender?: { url?: string };
      postMessage(message: unknown): void;
      disconnect(): void;
      onMessage: Event<(message: unknown) => void>;
      onDisconnect: Event<() => void>;
    }
    function connect(options: { name: string }): Port;
    const onConnect: Event<(port: Port) => void>;
    const id: string;
    function getManifest(): { version: string; name: string };
    function getURL(path: string): string;
    function sendMessage(message: unknown): Promise<unknown>;
    const onMessage: Event<(message: unknown, sender: unknown, reply: (r: unknown) => void) => boolean | undefined>;
    const onInstalled: Event<() => void>;
    const onMessageExternal: Event<
      (message: unknown, sender: { url?: string }, reply: (r: unknown) => void) => boolean | undefined
    >;
    const onStartup: Event<() => void>;
    function getPlatformInfo(): Promise<{ os: string }>;
  }

  export namespace i18n {
    function getMessage(name: string, substitutions?: string | string[]): string;
    function getUILanguage(): string;
  }

  export namespace storage {
    interface Area {
      get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    }
    const local: Area;
    const session: Area;
    const onChanged: Event<(changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void>;
  }

  export namespace tabs {
    interface Tab {
      id?: number;
      windowId: number;
      url?: string;
      title?: string;
      active: boolean;
      groupId: number;
      status?: string;
    }
    function query(q: { active?: boolean; currentWindow?: boolean; lastFocusedWindow?: boolean }): Promise<Tab[]>;
    function get(id: number): Promise<Tab>;
    function create(p: { url: string; active?: boolean }): Promise<Tab>;
    function update(id: number, p: { active?: boolean }): Promise<Tab>;
    function remove(id: number): Promise<void>;
    function group(p: { tabIds: number | number[]; groupId?: number }): Promise<number>;
    function ungroup(ids: number | number[]): Promise<void>;
    const onUpdated: Event<(id: number, change: { url?: string; title?: string; status?: string }, tab: Tab) => void>;
    const onRemoved: Event<(id: number) => void>;
    const onActivated: Event<(info: { tabId: number; windowId: number }) => void>;
  }

  export namespace tabGroups {
    function update(id: number, p: { title?: string; color?: string; collapsed?: boolean }): Promise<unknown>;
    function query(q: { title?: string; windowId?: number }): Promise<{ id: number; windowId: number }[]>;
  }

  export namespace _debugger {
    interface Debuggee {
      tabId?: number;
    }
    function attach(target: Debuggee, version: string): Promise<void>;
    function detach(target: Debuggee): Promise<void>;
    function sendCommand(target: Debuggee, method: string, params?: Record<string, unknown>): Promise<unknown>;
    const onDetach: Event<(source: Debuggee, reason: string) => void>;
  }

  export { _debugger as debugger };

  export namespace action {
    function setBadgeText(p: { text: string; tabId?: number }): Promise<void>;
    function setBadgeBackgroundColor(p: { color: string; tabId?: number }): Promise<void>;
  }

  export namespace sidePanel {
    function setPanelBehavior(p: { openPanelOnActionClick: boolean }): Promise<void>;
  }

  export namespace alarms {
    function create(name: string, p: { periodInMinutes: number }): Promise<void>;
    const onAlarm: Event<(alarm: { name: string }) => void>;
  }
}
