import { expect, test } from "bun:test";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { LENS_PLAN_PROTOCOL, type MachineRequest } from "@cyryx-orbit/adapters";
import { eq, schema } from "@cyryx-orbit/db";
import { browser, createTestServer, pairComputer, seedOrg, signUp } from "./harness";

// Test adapter only. The model receives one synthetic image with no expected
// value, call index or history. A failed read never falls back to the fixture.
const vision = process.env.ORBIT_TEST_LOCAL_VISION;
// The language pass chooses an operation. The fixture independently validates
// its preconditions before letting the disposable X11 editor see any input.
async function nextOperation(field: string, goal: string) {
  if (!vision || !/^[a-zA-Z0-9 ]{1,48}$/.test(field)) throw Error("Unreadable fixture");
  const prompt = [
    "Select the next action for a form using the examples. Never change existing text.",
    "Goal: Type Blue. Field: EMPTY. Action: type",
    "Goal: Type Red. Field: Red. Action: done",
    "Goal: Type Green. Field: Brown. Action: stop",
    `Goal: Type ${goal}. Field: ${field}. Action:`,
  ].join("\n");
  const proc = Bun.spawn(
    [
      "llama-completion",
      "--offline",
      "--no-warmup",
      "--no-display-prompt",
      "-no-cnv",
      "-t",
      "3",
      "-ngl",
      "0",
      "--temp",
      "0",
      "-n",
      "4",
      "-m",
      join(vision, "SmolVLM-500M-Instruct-Q8_0.gguf"),
      "--grammar",
      'root ::= " type" | " done" | " stop"',
      "-p",
      prompt,
    ],
    { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
  );
  const timer = setTimeout(() => proc.kill(), 30000);
  try {
    // Inherited terminal colors can wrap the first token on Windows.
    const answer = Bun.stripANSI(await new Response(proc.stdout).text())
      .replace(" [end of text]", "")
      .trim();
    console.info("Synthetic planner", JSON.stringify({ field, answer }));
    if ((await proc.exited) !== 0) throw Error("Offline planner failed");
    if (answer === "type" && field === "EMPTY") return { op: answer, x: 500, y: 500, text: goal };
    if (answer === "done" && field === goal) return { op: answer, text: field };
    throw Error("Local proposal conflicts with the visible field or needs review");
  } finally {
    clearTimeout(timer);
  }
}
async function readFixture(png: string, requestPrompt: string) {
  if (!vision || !png) throw Error("Missing offline test model or image");
  const dir = await mkdtemp(join(tmpdir(), "orbit-vision-"));
  try {
    const frame = join(dir, "frame.png");
    await writeFile(frame, Buffer.from(png, "base64"), { mode: 0o600 });
    const model = "SmolVLM-500M-Instruct-Q8_0.gguf";
    const proc = Bun.spawn(
      [
        "llama-mtmd-cli",
        "--offline",
        "--no-warmup",
        "-t",
        "3",
        "-ngl",
        "0",
        "-b",
        "512",
        "-ub",
        "512",
        "--temp",
        "0",
        "-n",
        "12",
        "-m",
        join(vision, model),
        "--mmproj",
        join(vision, `mmproj-${model}`),
        "--image",
        frame,
        "-p",
        "What is written here? Answer only with the exact text.",
      ],
      { stdin: "ignore", stdout: "pipe", stderr: "inherit" },
    );
    const timer = setTimeout(() => proc.kill(), 40000);
    try {
      const output = Bun.stripANSI(await new Response(proc.stdout).text())
        .trim()
        .replace(/\.$/, "");
      if ((await proc.exited) !== 0) throw Error("Offline inference failed");
      const match = /Type (Orbit 42) in the empty field[.]/.exec(requestPrompt);
      if (!match?.[1]) throw Error("Unexpected synthetic task");
      return await nextOperation(output, match[1]);
    } catch (error) {
      console.error("Offline synthetic fixture rejected", error);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function* lines(stream: ReadableStream<Uint8Array>) {
  let pending = "";
  const decoder = new TextDecoder();
  for await (const bytes of stream) {
    pending += decoder.decode(bytes, { stream: true });
    while (pending.includes("\n")) {
      const end = pending.indexOf("\n");
      yield pending.slice(0, end).trim();
      pending = pending.slice(end + 1);
    }
  }
}

// Opt in only on a machine with the local offline test image already built.
// No host X11 socket, host credentials, writable source tree or network.
test.skipIf(process.env.ORBIT_TEST_X11 !== "1")(
  "Computer Use sends a selected fixture through the signed workspace API and types the approved test proposal in Xvfb",
  async () => {
    const server = await createTestServer({ env: { ORBIT_PILOT_FEATURES: "desk,lens,team" } });
    const dir = await mkdtemp(join(tmpdir(), "orbit-computer-test-"));
    try {
      for (const file of [
        "assistant_api",
        "target",
        "speech",
        "orbit_lens",
        "native_probe",
        "native",
        "computer_input",
        "computer_wayland",
        "computer_safety",
        "computer_probe",
        "computer_session",
      ]) {
        await copyFile(resolve(import.meta.dir, "../../desktop/lens", `${file}.py`), join(dir, `${file}.py`));
      }
      const owner = browser(server);
      await signUp(owner, "orbit-e2e@pilot.example");
      const { orgId, agentId } = await seedOrg(owner);
      const api = (path: string, init?: Parameters<typeof owner>[1]) =>
        owner(`/api/app/organizations/${orgId}${path}`, init);
      const mac = await pairComputer(server, api, { os: "darwin", arch: "arm64", hostname: "test", version: "1.0.0" });
      const [person] = await server.db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, "orbit-e2e@pilot.example"));
      if (!person) throw Error("Missing fixture owner");
      const userId = person.id;
      const accountId = crypto.randomUUID();
      const machineId = mac.machineId;
      await server.db.insert(schema.machineAccounts).values({
        id: accountId,
        orgId,
        machineId,
        kind: "codex",
        createdBy: userId,
        authMethod: "cli_login",
        label: "Private plan",
      });
      await server.db
        .update(schema.agents)
        .set({ ownerUserId: userId, brain: "codex", brainAccountId: accountId, machineId, credentialId: null })
        .where(eq(schema.agents.id, agentId));
      const hub = server.engine.machineHub;
      const protocol = LENS_PLAN_PROTOCOL;

      const calls: MachineRequest[] = [];
      hub.status = async () => ({
        id: machineId,
        orgId,
        online: true,
        execAllowed: true,
        os: "darwin",
        protocol,
        executors: {},
        name: "test",
      });
      hub.call = (async (id: string, request: MachineRequest) => {
        if (id !== machineId || request.op !== "brain.route") throw Error("unexpected route");
        calls.push(request);
        return {
          json: {
            action: vision
              ? await readFixture(request.lens?.images[0] ?? "", request.prompt)
              : calls.length === 1
                ? { op: "type", x: 500, y: 500, text: "Orbit 42" }
                : { op: "done", text: "Orbit 42" },
          },
          model: vision ? "SmolVLM-500M" : "test-plan",
          usage: { input: 21, output: 5, cacheRead: 2, cacheWrite: 0 },
          durationMs: 1,
        };
      }) as typeof hub.call;
      const reviews = calls;
      const metered = server.provider.calls.length;
      const path = `/api/app/organizations/${orgId}/lens`;
      const options = (await (await owner(path)).json()) as {
        agents: { name: string; agentId: string; target: string }[];
      };
      const agent = options.agents.find((a) => a.name === "Deimos");
      if (!agent?.agentId) throw new Error("Missing test agent");
      const userTask = "Type Orbit 42 in the empty field.";
      const desktop = process.env.ORBIT_TEST_DESKTOP;
      const proc = Bun.spawn(
        [
          "docker",
          "run",
          "--pull",
          "never",
          "--rm",
          "-i",
          "--network",
          "none",
          "--cap-drop",
          "ALL",
          "--security-opt",
          "no-new-privileges",
          "--memory",
          "2g",
          "--cpus",
          "2",
          "--mount",
          `type=bind,source=${dir},target=/probe,readonly`,
          "-w",
          "/probe",
          "orbit-lens-check-local:qa8",
          "timeout",
          vision ? "150" : "50",
          "xvfb-run",
          "-n",
          "93",
          "python",
          "-B",
          "computer_probe.py",
          ...(vision ? ["--vision"] : []),
          desktop ? "--workspace" : "--bridge",
          ...(process.env.ORBIT_TEST_X11_TIMED === "1" ? ["--auto"] : []),
        ],
        { stdin: "pipe", stderr: "inherit", stdout: "pipe" },
      );
      let verified = false;
      let first = "";
      async function post(body: Record<string, unknown>) {
        const data = body.data as string;
        expect(body.mode).toBe("computer");
        if (desktop) expect(body.advancedClicks).toBe(true);
        expect(body.question).toBe(userTask);
        expect(body.target).toBe(agent?.target);
        expect(body.previous).toEqual(first ? ["type"] : []);
        expect(data.startsWith("iVBORw0KGgo")).toBe(true);
        if (first) expect(data !== first).toBe(true);
        const res = await owner(path, { json: body });
        expect(res.status).toBe(200);
        const reply = (await res.json()) as { answer: string };
        expect(JSON.parse(reply.answer)).toEqual(
          first ? { op: "done", text: "Orbit 42" } : { op: "type", x: 500, y: 500, text: "Orbit 42" },
        );
        first = data;
        return reply;
      }
      try {
        const rust = desktop
          ? Bun.spawn([desktop, "--ignored", "--nocapture", "--exact", "computer::tests::workspace_x11", "--quiet"], {
              stdin: "pipe",
              stdout: "pipe",
              stderr: "inherit",
            })
          : undefined;
        try {
          async function receiveHelperEvents() {
            for await (const line of lines(proc.stdout)) {
              if (line === "Verified supervised form entry") {
                verified = true;
                continue;
              }
              if (rust) {
                rust.stdin.write(`${line}\n`);
                await rust.stdin.flush();
              } else {
                const { event, data } = JSON.parse(line) as { event: string; data: string };
                expect(event).toBe("frame");
                const reply = await post({
                  mode: "computer",
                  target: agent?.target,
                  data,
                  question: userTask,
                  previous: first ? ["type"] : [],
                });
                proc.stdin.write(`${JSON.stringify(reply)}\n`);
                await proc.stdin.flush();
              }
            }
            rust?.stdin.end();
            expect(await proc.exited).toBe(0);
          }
          async function receiveDesktopRequests() {
            if (!rust) return;
            const request = { op: "start", agentId: agent?.agentId, goal: userTask, pt: false };
            rust.stdin.write(`${JSON.stringify({ info: options, request, orgId })}\n`);
            await rust.stdin.flush();
            for await (const line of lines(rust.stdout)) {
              if (line.startsWith("ORBIT_POST ")) {
                const reply = await post(JSON.parse(line.slice("ORBIT_POST ".length)));
                rust.stdin.write(`${JSON.stringify(reply)}\n`);
                await rust.stdin.flush();
              } else if (line.startsWith("{")) {
                proc.stdin.write(`${line}\n`);
                await proc.stdin.flush();
              }
            }
            expect(await rust.exited).toBe(0);
          }
          await Promise.all([receiveDesktopRequests(), receiveHelperEvents()]);
          expect(verified).toBe(true);
          expect(reviews).toHaveLength(2);
          expect(server.provider.calls).toHaveLength(metered);
        } finally {
          if (rust && rust.exitCode === null) rust.kill();
        }
      } finally {
        proc.stdin.end();
        if (proc.exitCode === null) proc.kill();
      }
    } finally {
      await server.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
  vision ? 200000 : 90000,
);
