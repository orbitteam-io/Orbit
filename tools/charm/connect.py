"""Orbit Charm USB connection or one-time Wi-Fi setup. Python 3.11+, pyserial, websockets>=14."""
import argparse
import asyncio
import base64
import getpass
import json
import time
from urllib.parse import urlsplit
import serial
from serial.tools import list_ports
from websockets.asyncio.client import connect


def check_url(url):
    dest = urlsplit(url)
    local = dest.hostname in ("localhost", "127.0.0.1", "::1")
    if not dest.hostname or dest.username or dest.password or dest.query or dest.fragment:
        raise ValueError("Use a server URL without credentials, query or fragment")
    if dest.scheme != "wss" and not (local and dest.scheme == "ws"):
        raise ValueError("Only wss outside loopback")
    if dest.path != "/api/charm/v1/socket":
        raise ValueError("Expected /api/charm/v1/socket")
    return url


def open_board(port):
    target = next((p for p in list_ports.comports() if p.device.casefold() == port.casefold()), None)
    if not target or (target.vid, target.pid) != (0x303A, 0x1001):
        raise RuntimeError("Expected Espressif USB Serial/JTAG. Check the port.")
    dev = serial.Serial(port=None, baudrate=921600, timeout=0.25, write_timeout=2)
    dev.dtr = False
    dev.rts = False
    dev.port = port
    dev.open()
    return dev


def wait_for(dev, expected):
    end = time.monotonic() + 20
    while time.monotonic() < end:
        line = dev.readline(200).strip()
        if line == expected:
            return
        if line == b"ORBIT-CHARM-183 INVALID":
            raise RuntimeError("Check the network name and WPA2/WPA3 password.")
        if line == b"ORBIT-CHARM-183 AUDIO_ERROR":
            print("Audio initialization failed. Check hardware.")
    raise TimeoutError("No Orbit setup prompt. Check the screen or restart the Charm.")


def write_config(dev, obj):
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()
    if len(raw) > 760:
        raise ValueError("Configuration too long")
    dev.write(raw + b"\n")


def provision(dev):
    ssid = input("2.4 GHz Wi-Fi network: ")
    password = getpass.getpass("Wi-Fi password (hidden): ")
    if not 1 <= len(ssid.encode()) <= 32 or not 8 <= len(password.encode()) <= 63:
        raise ValueError("Expected network name 1–32 bytes and password 8–63 bytes")
    write_config(dev, {"ssid": ssid, "password": password})
    wait_for(dev, b"ORBIT-CHARM-183 SAVED")
    print("Saved to the board. Check its screen.")


def encode(msg):
    if isinstance(msg, str):
        return b"T" + base64.b64encode(msg.encode()) + b"\n"
    return b"B" + base64.b64encode(msg) + b"\n"


def decode(line):
    if line[:1] not in (b"B", b"T"):
        raise ValueError("Unexpected frame")
    data = base64.b64decode(line[1:].strip(), validate=True)
    if len(data) > 1276:
        raise ValueError("Unexpected device frame size")
    return data if line[:1] == b"B" else data.decode()


async def relay(dev, url):
    async with connect(check_url(url), max_size=32768, open_timeout=10, compression=None) as socket:
        write_config(dev, {"transport": "usb"})
        await asyncio.to_thread(wait_for, dev, b"ORBIT-CHARM-183 USB")
        print("USB connected. Pair in Orbit > Devices > Orbit Charm. Ctrl+C ends the session.", flush=True)
        lock = asyncio.Lock()

        async def receive():
            while True:
                msg = await socket.recv()
                if isinstance(msg, str):
                    tag = json.loads(msg).get("type")
                    if tag in {"pair", "ready", "stored", "reply", "done", "error", "cancelled", "ring"}:
                        print("Orbit", tag, flush=True)
                async with lock:
                    await asyncio.to_thread(dev.write, encode(msg))

        async def send():
            pending = bytearray()
            while True:
                data = await asyncio.to_thread(dev.read, max(1, min(dev.in_waiting, 8192)))
                pending.extend(data)
                while b"\n" in pending:
                    raw, _, rest = pending.partition(b"\n")
                    pending = bytearray(rest)
                    if raw[:1] in (b"B", b"T"):
                        await socket.send(decode(bytes(raw)))
                if len(pending) > 8192:
                    raise ValueError("Malformed frame")

        async def keepalive():
            while True:
                await asyncio.sleep(4)
                async with lock:
                    await asyncio.to_thread(dev.write, b"P\n")

        async with asyncio.TaskGroup() as group:
            group.create_task(receive())
            group.create_task(send())
            group.create_task(keepalive())


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--port", required=True)
    group = p.add_mutually_exclusive_group(required=True)
    group.add_argument("--wifi", action="store_true")
    group.add_argument("--server", type=check_url)
    opts = p.parse_args()
    with open_board(opts.port) as dev:
        wait_for(dev, b"ORBIT-CHARM-183 SETUP")
        if opts.wifi:
            provision(dev)
        else:
            asyncio.run(relay(dev, opts.server))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("Disconnected")
