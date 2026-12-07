import { expect, test } from "bun:test";
import { loginFailureOf } from "../../runner/accounts";

test("a CLI that crashed on an instruction the processor lacks reads as the processor, not as an error of its own", () => {
  // Windows' STATUS_ILLEGAL_INSTRUCTION, as either sign of the exit code, and a shell's 128 + SIGILL.
  expect(loginFailureOf("", 3221225501)).toBe("cpu");
  expect(loginFailureOf("", -1073741795)).toBe("cpu");
  expect(loginFailureOf("", 132)).toBe("cpu");
  expect(loginFailureOf("Illegal instruction (core dumped)")).toBe("cpu");
  expect(loginFailureOf("panic(main thread): Illegal instruction at address 0x1")).toBe("cpu");
  expect(loginFailureOf("error: CPU lacks AVX support")).toBe("cpu");
  // Anything else keeps its own reason.
  expect(loginFailureOf("panic: something else", 1)).toBe("cli_exit");
  expect(loginFailureOf("dial tcp: no such host", 1)).toBe("network");
  expect(loginFailureOf("about avoiding avx in docs", 1)).toBe("cli_exit");
});
