"""Prepare a verified backup and optionally install the pilot on a confirmed 1.83 inch board."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from datetime import datetime
from serial.tools import list_ports

SIZE = 16 * 1024 * 1024
ROOT = Path(__file__).resolve().parent
IMAGE = ROOT / "Orbit-Charm-183-factory.bin"


def digest(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--port", required=True)
    ap.add_argument("--backup-dir", type=Path, required=True)
    ap.add_argument("--install", action="store_true", help="Write only after backup, checks and physical confirmation")
    args = ap.parse_args()
    entry = next((p for p in list_ports.comports() if p.device.casefold() == args.port.casefold()), None)
    if not entry or (entry.vid, entry.pid) != (0x303A, 0x1001):
        raise SystemExit("Use Espressif native USB on the confirmed 1.83 inch board.")
    manifest = json.loads((ROOT / "manifest.json").read_text())
    if digest(IMAGE) != manifest["sha256"] or IMAGE.stat().st_size != manifest["bytes"]:
        raise SystemExit("Image hash or length mismatch.")
    def tool(*params, hold=False):
        # Resets between read, verify and write may run the old app and change NVS/OTA metadata.
        current = next((p for p in list_ports.comports() if p.device.casefold() == args.port.casefold()), None)
        if not current or not entry.serial_number or current.serial_number != entry.serial_number or (
            current.vid, current.pid
        ) != (entry.vid, entry.pid):
            raise SystemExit("USB device changed. Stopped without further writes.")
        result = subprocess.run([sys.executable, "-m", "esptool", "--chip", "esp32s3", "--port", args.port,
                                 "--baud", "921600", "--after", "no-reset" if hold else "hard-reset",
                                 *map(str, params)], capture_output=True, text=True)
        if result.returncode:
            raise SystemExit("esptool stopped. Check the port and cable. " + result.stderr[-300:])
        return result.stdout.lower()
    info = tool("flash-id")
    if "detected flash size: 16mb" not in info or "psram 8mb" not in info:
        raise SystemExit("Expected ESP32-S3, 16 MB flash and 8 MB PSRAM.")
    state = tool("get-security-info")
    if "secure boot: disabled" not in state or "flash encryption: disabled" not in state:
        raise SystemExit("Use a development board without secure boot or flash encryption.")
    args.backup_dir.mkdir(parents=True, exist_ok=True)
    backup = args.backup_dir / ("before-orbit-" + datetime.now().strftime("%Y%m%d-%H%M%S") + ".bin")
    if backup.exists():
        raise SystemExit("Backup already exists.")
    print("Backing up the whole board. Keep the cable connected.", flush=True)
    tool("read-flash", "0", "0x1000000", backup, hold=True)
    if backup.stat().st_size != SIZE:
        raise SystemExit("Incomplete backup.")
    tool("verify-flash", "0", backup, hold=args.install)
    sha = digest(backup)
    backup.with_suffix(".sha256").write_text(sha + "\n", encoding="ascii")
    print("Verified backup:", backup)
    if not args.install:
        return
    print("This replaces the existing firmware and settings. Check the exact Waveshare model and leave USB connected.")
    if input("Type WAVESHARE-183 to continue: ").strip() != "WAVESHARE-183":
        raise SystemExit("Stopped without writing. Press RESET to resume.")
    if digest(backup) != sha or digest(IMAGE) != manifest["sha256"]:
        raise SystemExit("A file changed.")
    tool("verify-flash", "0", backup, hold=True)
    tool("write-flash", "0", IMAGE, hold=True)
    tool("verify-flash", "0", IMAGE)
    print("Image verified. Check the screen. No cloud connection has been tested.")


if __name__ == "__main__":
    main()
