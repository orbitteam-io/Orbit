"""Build and exercise the bundled application on the native OS."""

import json
import plistlib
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


def prepare_mac_bundle():
    """Give the embedded helper a stable TCC identity before the outer app is signed."""
    bundle = Path("dist/OrbitLens.app")
    info = bundle / "Contents/Info.plist"
    executable = bundle / "Contents/MacOS/OrbitLens"
    if not info.is_file() or not executable.is_file():
        raise RuntimeError("PyInstaller did not produce the OrbitLens macOS app bundle")
    with info.open("rb") as source:
        values = plistlib.load(source)
    values.update(
        {
            "CFBundleIdentifier": "com.cyryxlabs.orbit.lens",
            "LSUIElement": True,
            "NSMicrophoneUsageDescription": "Orbit Lens uses the microphone only when you start on-device dictation.",
        }
    )
    with info.open("wb") as destination:
        plistlib.dump(values, destination, sort_keys=True)
    # Editing Info.plist invalidates PyInstaller's ad-hoc signature. Sign the
    # complete nested app before Tauri seals it into Orbit.app/Contents/Resources.
    identity = os.environ.get("APPLE_SIGNING_IDENTITY", "-")
    run("codesign", "--force", "--deep", "--sign", identity, str(bundle))
    run("codesign", "--verify", "--deep", "--strict", str(bundle))
    return bundle, executable


def verify_mac_tauri_bundle():
    """Exercise the helper after Tauri has copied and sealed its app bundle."""
    target = Path(os.environ.get("CARGO_TARGET_DIR", root.parent / "src-tauri" / "target"))
    if not target.is_absolute():
        target = root.parent / target
    app = target / "release" / "bundle" / "macos" / "Orbit.app"
    helper = app / "Contents" / "Resources" / "lens" / "OrbitLens.app"
    executable = helper / "Contents" / "MacOS" / "OrbitLens"
    if not executable.is_file() or not os.access(executable, os.X_OK):
        raise RuntimeError(f"Bundled macOS helper executable is missing: {executable}")
    # macOS.files copies the app as a directory. A flat resource glob would
    # dereference PyInstaller's framework links and invalidate the nested seal.
    source = root / "dist" / "OrbitLens.app"
    for link in source.rglob("*"):
        if link.is_symlink():
            copy = helper / link.relative_to(source)
            if not copy.is_symlink() or os.readlink(copy) != os.readlink(link):
                raise RuntimeError(f"Bundled helper link changed: {copy}")
    broken = [path for path in helper.rglob("*") if path.is_symlink() and not path.exists()]
    if broken:
        raise RuntimeError(f"Bundled macOS helper has broken links: {broken[:3]}")
    run("codesign", "--verify", "--deep", "--strict", str(helper))
    run("codesign", "--verify", "--deep", "--strict", str(app))
    result = subprocess.run(
        [executable, "--self-test", "--pipe-test"], capture_output=True, timeout=35
    )
    result.check_returncode()
    output = json.loads(result.stdout)
    if not output["png"].startswith("iVBORw0KGgo"):
        raise RuntimeError("Bundled macOS helper protocol failed")
    print("Verified helper inside signed Tauri app:", executable.resolve())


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
    if sys.platform == "darwin":
        bundle, exe = prepare_mac_bundle()
    else:
        bundle = None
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
    if bundle:
        print("Verified signed macOS helper bundle:", bundle.resolve())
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
        config = (
            "src-tauri/tauri.lens.macos.conf.json"
            if sys.platform == "darwin"
            else "src-tauri/tauri.lens.conf.json"
        )
        run(
            "node",
            cli,
            "build",
            "--config",
            config,
            "--features",
            "lens-desktop",
        )
        if sys.platform == "darwin":
            verify_mac_tauri_bundle()


if __name__ == "__main__":
    build()
