"""Build and exercise the bundled application on the native OS."""

import json
from pathlib import Path
import os
import subprocess
import sys

root = Path(__file__).resolve().parent
os.chdir(root)


def run(*args):
    subprocess.run(args, check=True)


def prepare_speech():
    import hashlib
    import shutil
    import urllib.request
    from speech import MODEL
    path = root / "build" / MODEL
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.is_file():
        url = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/" + MODEL
        with urllib.request.urlopen(url, timeout=180) as src, path.open("wb") as dest:
            shutil.copyfileobj(src, dest)
    with path.open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb":
            raise RuntimeError("Unexpected speech model checksum")
    return path


def build():
    run(sys.executable, "-m", "unittest")
    run(sys.executable, "orbit_lens.py", "--self-test")
    opts = ["--add-data", str(prepare_speech()) + ":speech"]
    if sys.platform == "win32":
        opts.append("--windowed")
    elif sys.platform == "darwin":
        opts += ["--windowed", "--osx-bundle-identifier", "com.cyryxlabs.orbit.lens"]
    else:
        opts += ["--collect-submodules", "dbus_next", "--collect-submodules", "Xlib"]
    icon = Path(
        "../src-tauri/icons/icon." + ("ico" if sys.platform == "win32" else "icns")
    )
    if icon.is_file():
        opts += ["--icon", str(icon)]
    run(
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--onedir",
        "--noupx",
        "--name",
        "OrbitLens",
        "--add-data",
        "../src/lens/orbit.png:.",
        "--add-data",
        "licenses:licenses",
        "--exclude-module",
        "PyQt5",
        "--exclude-module",
        "PyQt6",
        "--exclude-module",
        "PySide2",
        "--exclude-module",
        "PIL",
        "--exclude-module",
        "tkinter",
        *opts,
        "orbit_lens.py",
    )
    exe = Path("dist/OrbitLens") / (
        "OrbitLens.exe" if sys.platform == "win32" else "OrbitLens"
    )
    result = subprocess.run(
        [exe, "--self-test", "--pipe-test"], capture_output=True, timeout=35
    )
    result.check_returncode()
    obj = json.loads(result.stdout)
    if not obj["png"].startswith("iVBORw0KGgo") or not (160 <= obj["width"] <= 200):
        raise RuntimeError("Packaged selector failed")
    point = subprocess.run(
        [exe, "--point-pipe-test"],
        input=b"capture\n",
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=35,
    )
    point.check_returncode()
    event = json.loads(point.stdout)
    if event != {
        "event": "selection",
        "x": 10,
        "y": 20,
        "width": 8,
        "height": 8,
        "png": "iVBORw0KGgoSYNTHETIC",
    }:
        raise RuntimeError(f"Packaged point pipe failed: {event!r}")
    print("Verified packaged selector:", exe.resolve())
    print("Verified packaged windowed point pipe")
    check = subprocess.run(
        [exe, "--computer-pipe-test"],
        input=b'{"op":"move","x":1,"y":1}\n',
        capture_output=True,
        check=True,
        timeout=30,
    )
    if json.loads(check.stdout) != {"event": "pipe-ok"}:
        raise RuntimeError("Computer Use pipes unavailable")
    print("Verified packaged Computer Use pipes")
    if "--tauri" in sys.argv:
        os.chdir(root.parent)
        run("bun", "scripts/icons.ts")
        cli = subprocess.check_output(
            ["node", "-p", "require.resolve('@tauri-apps/cli/tauri.js')"], text=True
        ).strip()
        run("node", cli, "icon", "app-icon-tile.png")
        if sys.platform == "win32":
            run("bun", "scripts/installer-art.ts")
        vite = subprocess.check_output(
            [
                "node",
                "-p",
                "require('node:path').join(require.resolve('vite/package.json'),'..','bin','vite.js')",
            ],
            text=True,
        ).strip()
        run("node", vite, "build")
        run(
            "node",
            cli,
            "build",
            "--config",
            "src-tauri/tauri.lens.conf.json",
            "--features",
            "lens-desktop",
        )


if __name__ == "__main__":
    build()
