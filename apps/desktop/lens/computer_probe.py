"""Exercise real X11 events only inside a disposable offline Xvfb container."""

import sys
import json
import subprocess
import time
import os
import queue
import threading
from PySide6.QtWidgets import QApplication, QLineEdit
from PySide6.QtCore import Qt
from PySide6.QtTest import QTest
from native_probe import isolated_x11


def main():
    if not isolated_x11() or os.environ.get("DISPLAY") != ":93":
        raise RuntimeError("Only on the isolated test display")
    from Xlib import X, display, XK
    from Xlib.ext import xtest

    app = QApplication([])
    screen = app.primaryScreen().geometry()
    d = display.Display()
    root = d.screen().root

    class Field(QLineEdit):
        wheels = 0
        clicks = 0
        doubles = 0
        rights = 0

        def mouseDoubleClickEvent(self, event):
            self.doubles += 1
            event.accept()

        def wheelEvent(self, event):
            self.wheels += event.angleDelta().y()
            event.accept()

        def mousePressEvent(self, event):
            if event.button() == Qt.RightButton:
                self.rights += 1
                event.accept()
                return
            self.clicks += 1
            super().mousePressEvent(event)

    field = Field()
    field.setGeometry(240, 400, 640, 120)
    if "--vision" in sys.argv:
        sys.argv.remove("--vision")
        field.setStyleSheet("QLineEdit { color:black; background:white; font-size:48px; padding-left:34px; }")
        from PySide6.QtGui import QPalette, QColor
        colors = field.palette()
        colors.setColor(QPalette.PlaceholderText, QColor("#444444"))
        field.setPalette(colors)
        field.setPlaceholderText("EMPTY")
        app.setCursorFlashTime(0)
    if "--clicks" in sys.argv:
        field.setContextMenuPolicy(Qt.NoContextMenu)
        app.setCursorFlashTime(0)
    if "--actions" in sys.argv:
        field.setText("Orbit 42")
        field.setCursorPosition(0)
        app.setCursorFlashTime(0)
    field.show()
    QTest.qWait(120)
    target = d.create_resource_object("window", int(field.winId()))
    target.set_input_focus(X.RevertToParent, X.CurrentTime)
    d.sync()
    scenario = next(
        (
            arg
            for arg in (
                "--focus",
                "--stop",
                "--stale",
                "--interrupt",
                "--takeover",
                "--shortcut",
                "--actions",
                "--clicks",
                "--auto",
                "--manual",
            )
            if arg in sys.argv
        ),
        None,
    )
    if scenario:
        sys.argv.remove(scenario)
    workspace = "--workspace" in sys.argv
    if workspace:
        sys.argv.remove("--workspace")
    bridge = workspace or "--bridge" in sys.argv
    if "--bridge" in sys.argv:
        sys.argv.remove("--bridge")
    if bridge and scenario and scenario != "--auto":
        raise RuntimeError("Choose a single scenario")
    command = (
        [sys.executable, "-B", "orbit_lens.py"] if len(sys.argv) == 1 else [sys.argv[1]]
    )
    helper = subprocess.Popen(
        [*command, "--computer-use"], stdin=subprocess.PIPE, stdout=subprocess.PIPE
    )
    messages = queue.Queue()

    def read():
        for line in helper.stdout:
            messages.put(json.loads(line))

    threading.Thread(target=read, daemon=True).start()

    def send(obj):
        helper.stdin.write(json.dumps(obj).encode() + b"\n")
        helper.stdin.flush()

    def wait(check, limit=8):
        until = time.monotonic() + limit
        while time.monotonic() < until:
            QTest.qWait(35)
            if check():
                return
            if not messages.empty() and messages.queue[0]["event"] in (
                "permission",
                "changed",
                "invalid",
            ):
                raise AssertionError(messages.queue[0]["event"])
        raise AssertionError(
            "Wait expired, status="
            + str(helper.poll())
            + ", events="
            + str([m["event"] for m in messages.queue])
        )

    def event(name):
        wait(lambda: not messages.empty())
        got = messages.get()
        assert got["event"] == name, (got["event"], name)
        if workspace and name != "frame":
            print(json.dumps(got), flush=True)
        return got

    def bar():
        for w in root.query_tree().children:
            if (
                w.get_attributes().map_state == X.IsViewable
                and w.get_geometry().width == 720
            ):
                return w.get_geometry()

    def move(x, y):
        xtest.fake_input(d, X.MotionNotify, x=x, y=y)
        d.sync()
        QTest.qWait(80)

    def click(x, y, end=None):
        move(x, y)
        xtest.fake_input(d, X.ButtonPress, 1)
        d.sync()
        QTest.qWait(55)
        if end:
            move(*end)
        xtest.fake_input(d, X.ButtonRelease, 1)
        d.sync()
        QTest.qWait(110)

    try:
        config = dict(
            agent="Test",
            model="fixture",
            provider="offline",
            goal="Type Orbit 42",
            pt=False,
        )
        if workspace:
            config = json.loads(sys.stdin.readline())
            if (
                config["agent"] != "Deimos"
                or config["goal"] != "Type Orbit 42 in the empty field."
            ):
                raise RuntimeError("Unexpected desktop task")
        send(config)
        wait(lambda: bool(bar()))
        b = bar()
        if scenario in ("--auto", "--manual"):
            click(b.x + 20, b.y + b.height - 19)
        click(b.x + 566, b.y + 27)
        target.set_input_focus(X.RevertToParent, X.CurrentTime)
        d.sync()
        wait(
            lambda: any(
                w.get_geometry().width == screen.width()
                and w.get_attributes().map_state == X.IsViewable
                for w in root.query_tree().children
            )
        )
        if scenario == "--actions":
            # Try a tiny selection and one that crosses the controller.
            # Neither should send an image or terminate the task.
            click(270, 420, (272, 425))
            b = bar()
            click(b.x - 40, b.y + 80, (b.x + 140, b.y + 200))
            QTest.qWait(400)
            assert messages.empty() and helper.poll() is None
            click(b.x + 550, b.y + 27)
            wait(lambda: bar() and bar().y > screen.height() // 2)
            print(
                "Retried selection and moved the controller to the bottom", flush=True
            )
        click(250, 410, (850, 506))
        image = event("frame")
        assert image["data"].startswith("iVBORw0KGgo")
        if scenario == "--clicks":
            for kind, x in [("right_click", 180), ("double_click", 750)]:
                assert image.get("advancedClicks") is True
                send({"proposal": json.dumps(dict(op=kind, x=x, y=500))})
                event("review")
                b = bar()
                click(b.x + 580, b.y + 28)
                assert event("acted")["op"] == kind
                image = event("frame")
            assert (field.rights, field.doubles, field.clicks) == (1, 1, 1), (
                field.rights,
                field.doubles,
                field.clicks,
            )
            send({"proposal": json.dumps(dict(op="double_click", x=750, y=500))})
            event("handoff")
            helper.stdin.close()
            assert helper.wait(timeout=4) == 0
            assert field.doubles == 1
            print(
                "Verified native right and double clicks, blocked duplicate", flush=True
            )
            return
        if scenario == "--actions":
            for action in [
                dict(op="wait"),
                dict(op="key", key="right"),
                dict(op="drag", x=20, y=500, toX=400, toY=500),
            ]:
                send({"proposal": json.dumps(action)})
                if action["op"] != "wait":
                    event("review")
                    b = bar()
                    click(b.x + 580, b.y + 28)
                assert event("acted")["op"] == action["op"]
                event("frame")
                if action["op"] == "key":
                    assert field.cursorPosition() == 1
            assert field.selectedText() and field.clicks == 1
            send({"proposal": json.dumps(dict(op="done", text="Verified"))})
            event("done")
            helper.stdin.close()
            assert helper.wait(timeout=4) == 0
            print(
                "Verified native wait, key navigation, drag and selection", flush=True
            )
            return
        if not bridge and not scenario:
            for op in ("move", "scroll", "click"):
                action = dict(op=op, x=420, y=500)
                if op == "scroll":
                    action["delta"] = -1
                send({"proposal": json.dumps(action)})
                if op != "move":
                    event("review")
                    b = bar()
                    click(b.x + 580, b.y + 28)
                assert event("acted")["op"] == op
                event("frame")
            assert field.wheels < 0 and field.clicks == 1
            print("Real X11 pointer, wheel and click events passed", flush=True)
        expected = dict(op="type", x=500, y=500, text="Orbit 42")
        if scenario in ("--interrupt", "--takeover"):
            expected["text"] = "Orbit 42 " * 15
        proposal = json.dumps(expected)
        if bridge:
            print(json.dumps(image), flush=True)
            proposal = json.loads(sys.stdin.readline())[
                "proposal" if workspace else "answer"
            ]
            if json.loads(proposal) != expected:
                raise RuntimeError("Only the test fixture text is permitted")
        send({"proposal": proposal})
        event("review")
        assert not field.text()
        b = bar()
        if scenario == "--manual":
            click(b.x + 545, b.y + 28)
            QTest.qWait(4800)
            assert messages.empty() and not field.text() and field.clicks == 0
            click(b.x + 670, b.y + 28)
            event("stopped")
            helper.stdin.close()
            assert helper.wait(timeout=4) == 0
            print("Manual override cancelled pending action", flush=True)
            return
        if scenario == "--auto" and not bridge:
            QTest.qWait(2200)
            assert messages.empty() and not field.text() and field.clicks == 0
            event("acted")
            event("frame")
            assert field.text() == "Orbit 42" and field.clicks == 1
            click(b.x + 670, b.y + 28)
            event("stopped")
            helper.stdin.close()
            assert helper.wait(timeout=4) == 0
            print("Local opt-in and timed action verified", flush=True)
            return
        if scenario in ("--interrupt", "--takeover"):
            click(b.x + 580, b.y + 28)
            wait(lambda: len(field.text()) > 0)
            if scenario == "--takeover":
                move(280, 430)
            else:
                b = bar()
                click(b.x + 670, b.y + 28)
            event("stopped")
            partial = field.text()
            assert 0 < len(partial) < len(expected["text"])
            assert expected["text"].startswith(partial)
            helper.stdin.close()
            assert helper.wait(timeout=4) == 0
            QTest.qWait(400)
            assert field.text() == partial and field.clicks == 1
            print(scenario, "interrupted typing, no later characters", flush=True)
            return
        if scenario and scenario != "--auto":
            if scenario == "--focus":
                other = QLineEdit()
                other.show()
                QTest.qWait(120)
                d.create_resource_object("window", int(other.winId())).set_input_focus(
                    X.RevertToParent, X.CurrentTime
                )
                d.sync()
                event("changed")
                assert not other.text()
            elif scenario == "--shortcut":
                keys = [d.keysym_to_keycode(XK.string_to_keysym(name)) for name in ("Control_L", "Shift_L", "F8")]
                for key in keys:
                    xtest.fake_input(d, X.KeyPress, key)
                for key in reversed(keys):
                    xtest.fake_input(d, X.KeyRelease, key)
                d.sync()
                event("stopped")
            elif scenario == "--stop":
                click(b.x + 670, b.y + 28)
                event("stopped")
            else:
                field.setStyleSheet("background-color: red")
                QTest.qWait(100)
                click(b.x + 580, b.y + 28)
                event("changed")
            helper.stdin.close()
            assert helper.wait(timeout=4) == 0
            assert not field.text() and field.clicks == 0
            print("No input after", scenario, flush=True)
            return
        if scenario == "--auto":
            QTest.qWait(2000)
            assert messages.empty() and not field.text() and field.clicks == 0
        else:
            click(b.x + 580, b.y + 28)
        event("acted")
        second = event("frame")
        if bridge:
            print(json.dumps(second), flush=True)
            final = json.loads(sys.stdin.readline())[
                "proposal" if workspace else "answer"
            ]
            if json.loads(final)["op"] != "done":
                raise RuntimeError("Unexpected result")
            send({"proposal": final})
            event("done")
            helper.stdin.close()
            assert helper.wait(timeout=4) == 0
            assert field.text() == "Orbit 42"
            print("Verified supervised form entry", flush=True)
            return
        assert field.text() == "Orbit 42", repr(field.text())
        print(
            "Native drag, capture, supervised click, keyboard and post-action capture passed",
            flush=True,
        )
        for key in ("Control_L", "Shift_L", "F8"):
            xtest.fake_input(
                d, X.KeyPress, d.keysym_to_keycode(XK.string_to_keysym(key))
            )
        for key in ("F8", "Shift_L", "Control_L"):
            xtest.fake_input(
                d, X.KeyRelease, d.keysym_to_keycode(XK.string_to_keysym(key))
            )
        d.sync()
        event("stopped")
        helper.stdin.close()
        assert helper.wait(timeout=4) == 0
        print("Native Ctrl+Shift+F8 stopped an in-flight request", flush=True)
    finally:
        if helper.poll() is None:
            helper.terminate()
            helper.wait(timeout=5)
        d.close()


if __name__ == "__main__":
    main()
