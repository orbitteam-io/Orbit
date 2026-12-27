/** Cooperative drain for a single server process. No network control endpoint or request data. */
type Listener = { readonly pendingRequests: number; readonly pendingWebSockets: number };
type ReadState = () => string;

export class DrainAdmission {
  private phase: "open" | "closed" | "sealed" = "open";
  private generation = 0;
  private stopSeen = false;
  private readonly boot = `${Date.now()}-${crypto.getRandomValues(new Uint32Array(1))[0]}`;
  private app?: Listener;
  private operator?: Listener | null;
  private polls: () => number = () => 0;
  private handlers = 0;
  private upgrades = 0;
  private accepted = 0;
  private rejected = 0;
  private completedUpgrades = 0;
  private opens = 0;
  private closes = 0;
  private callbacks = 0;
  private runningTicks = 0;
  private heldTicks = 0;
  private heldNotifications = 0;
  private background = 0;

  // Finish admitted work, including its outbox, before sealing the process.
  beginTick(name: string) {
    if (this.closed && (this.phase === "sealed" || name !== "outbox")) {
      this.heldTicks++;
      if (name === "notifications") this.heldNotifications++;
      return false;
    }
    this.runningTicks++;
    return true;
  }

  endTick() {
    if (this.runningTicks < 1) this.fault();
    else this.runningTicks--;
  }

  // Detached tasks (e.g. presence updates) can outlive the socket that started them.
  track<T>(work: Promise<T>): Promise<T> {
    this.background++;
    return work.finally(() => {
      this.background--;
    });
  }

  private faults = 0;
  private highHandlers = 0;
  private highUpgrades = 0;
  private highCallbacks = 0;
  private readonly sockets = new Set<object>();
  private readonly closing = new WeakSet<object>();

  constructor(private readonly state: ReadState) {}

  observe(app: Listener, operator: Listener | null, polls: () => number = () => 0) {
    if (this.app) throw new Error("listeners already bound");
    this.app = app;
    this.operator = operator;
    this.polls = polls;
  }

  private get epoch() {
    return this.boot + "-" + this.generation;
  }

  private close() {
    if (this.phase !== "open") return;
    this.phase = "closed";
    this.generation++;
  }

  private fault() {
    this.faults++;
    this.close();
  }

  evidenceLost() {
    this.fault();
  }

  // A stale 'open' cannot undo a close. Only an explicit resume of the current generation
  // can reopen before sealing. A stop signal (even one refused while busy) latches the close.
  get closed() {
    if (this.phase === "sealed") return true;
    let marker: string;
    try {
      marker = this.state();
    } catch {
      this.close();
      return true;
    }
    const resume = marker === "resume:" + this.epoch;
    if (this.phase === "open") {
      if (marker !== "open" && !resume) this.close();
    } else if (marker === "seal:" + this.epoch && this.idle()) {
      this.phase = "sealed";
    } else if (resume && !this.stopSeen && !this.faults) {
      this.phase = "open";
    }
    return this.phase !== "open";
  }

  async accept<T extends Response | undefined>(request: Request, dispatch: () => T | Promise<T>, app = true) {
    const upgrade = request.headers.has("upgrade");
    const probe =
      app &&
      !upgrade &&
      (request.method === "GET" || request.method === "HEAD") &&
      new URL(request.url).pathname === "/api/health";
    if (this.closed && !probe) {
      this.rejected++;
      return Response.json(
        { error: { code: "draining", message: "This instance is draining." } },
        { status: 503, headers: { "cache-control": "no-store", "retry-after": "2" } },
      );
    }
    // No await between the check and these increments, including for delayed WS authentication.
    this.handlers++;
    if (!probe) this.accepted++;
    if (upgrade) this.upgrades++;
    this.highHandlers = Math.max(this.highHandlers, this.handlers);
    this.highUpgrades = Math.max(this.highUpgrades, this.upgrades);
    try {
      const result = await dispatch();
      if (result === undefined) {
        if (!app || !upgrade) this.fault();
        this.completedUpgrades++;
      }
      return result;
    } finally {
      if (upgrade) this.upgrades--;
      this.handlers--;
    }
  }

  async event<T>(type: "open" | "close" | "message", socket: object, dispatch: () => Promise<T>) {
    this.callbacks++;
    this.highCallbacks = Math.max(this.highCallbacks, this.callbacks);
    if (type === "open") {
      if (this.sockets.has(socket)) this.fault();
      this.sockets.add(socket);
      this.opens++;
    } else if (!this.sockets.has(socket) || this.closing.has(socket)) {
      this.fault();
    }
    if (type === "close") this.closing.add(socket);
    try {
      return await dispatch();
    } finally {
      if (type === "close") {
        this.sockets.delete(socket);
        this.closes++;
      }
      this.callbacks--;
    }
  }

  private nativeCounts() {
    const app = this.app;
    const operator = this.operator;
    // Streaming bodies can outlive a fetch callback. Missing native observations are never zero.
    return {
      whatsappPolls: this.polls(),
      appHttp: app?.pendingRequests ?? null,
      appWs: app?.pendingWebSockets ?? null,
      operatorHttp: operator === null ? 0 : (operator?.pendingRequests ?? null),
      operatorWs: operator === null ? 0 : (operator?.pendingWebSockets ?? null),
    };
  }

  private idle(native = this.nativeCounts()) {
    // open may precede OR follow the resolution of the upgrade. Require both halves and every close.
    return (
      this.faults === 0 &&
      this.handlers === 0 &&
      this.upgrades === 0 &&
      this.callbacks === 0 &&
      this.runningTicks === 0 &&
      this.background === 0 &&
      this.completedUpgrades === this.opens &&
      this.opens === this.closes &&
      this.sockets.size === 0 &&
      Object.values(native).every((value) => value === 0)
    );
  }

  snapshot() {
    const closed = this.closed;
    const native = this.nativeCounts();
    const listenerIdle = closed && this.idle(native);
    return {
      at: Date.now(),
      epoch: this.epoch,
      phase: this.phase,
      stopSeen: this.stopSeen,
      accepted: this.accepted,
      rejected: this.rejected,
      handlers: this.handlers,
      upgrades: this.upgrades,
      completedUpgrades: this.completedUpgrades,
      opens: this.opens,
      closes: this.closes,
      sockets: this.sockets.size,
      callbacks: this.callbacks,
      runningTicks: this.runningTicks,
      heldTicks: this.heldTicks,
      heldNotifications: this.heldNotifications,
      background: this.background,
      highHandlers: this.highHandlers,
      highUpgrades: this.highUpgrades,
      highCallbacks: this.highCallbacks,
      faults: this.faults,
      native,
      listenerIdle,
    };
  }

  // Require a fresh signal after sealing. The controller must check durable jobs and other processes separately.
  requestStop() {
    const sealedBeforeSignal = this.phase === "sealed";
    this.stopSeen = true;
    this.close();
    const state = this.snapshot();
    if (!sealedBeforeSignal || state.phase !== "sealed" || !state.listenerIdle) return false;
    try {
      return this.state() === "seal:" + this.epoch;
    } catch {
      return false;
    }
  }
}
