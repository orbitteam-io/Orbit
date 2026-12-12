"""Run only the isolated Orbit USB echo bench. Requires the full repository, Bun and FFmpeg."""
import argparse
import asyncio
import os
from pathlib import Path
import re
import subprocess
import threading

from connect import open_board, relay, wait_for

ROOT = Path(__file__).resolve().parents[2]
URL = "ws://127.0.0.1:37383/api/charm/v1/socket"


def run(port):
    if not (ROOT / "apps/server/test/harness.ts").exists():
        raise SystemExit("Run tools/charm/usb_test.py in the Orbit source tree.")
    if os.environ.get("DATABASE_URL") or os.environ.get("TEST_DATABASE_URL"):
        raise SystemExit("Run without a database URL.")
    with open_board(port) as board:
        wait_for(board, b"ORBIT-CHARM-183 SETUP")
        server = subprocess.Popen(
            ["bun", "--no-env-file", "tools/charm/bench.ts"], cwd=ROOT,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8",
        )

        def claim(code):
            if server.poll() is not None or not re.fullmatch("[A-HJ-NP-Z]{6}", code):
                raise RuntimeError("Local pairing failed")
            print(code, file=server.stdin, flush=True)

        def logs():
            for line in server.stdout:
                print(line.rstrip(), flush=True)

        try:
            for line in server.stdout:
                if line.strip() == "LOCAL ECHO ONLY. Connect via " + URL:
                    break
            else:
                raise RuntimeError("The test server did not start.")
            threading.Thread(target=logs, daemon=True).start()
            asyncio.run(relay(board, URL, local_pair=claim))
        finally:
            if server.poll() is None:
                try:
                    print("exit", file=server.stdin, flush=True)
                    server.wait(timeout=10)
                except (BrokenPipeError, subprocess.TimeoutExpired):
                    server.terminate()
                    server.wait(timeout=5)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", required=True)
    try:
        run(parser.parse_args().port)
    except KeyboardInterrupt:
        print("Bench closed. Tap Reconectar to return to the setup screen.")
