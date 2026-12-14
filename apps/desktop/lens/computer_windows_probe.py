"""Opt-in Windows acceptance. Only a visible, dedicated test editor. No network, OS grant or files."""

import ctypes as c
import json
import os
import subprocess
import sys
import time
import uuid

from PySide6.QtCore import Qt, QPoint
from PySide6.QtGui import QShortcut, QKeySequence
from PySide6.QtWidgets import QApplication, QLineEdit
from PySide6.QtTest import QTest


def controller():
    from computer_input import Windows, Changed
    from computer_session import Session
    import computer_session

    data = json.loads(sys.stdin.readline())
    io = Windows()
    hwnd = data["window"]
    pid = c.c_ulong()
    u = io.user
    u.GetWindowThreadProcessId(hwnd, c.byref(pid))
    title = c.create_unicode_buffer(128)
    u.GetWindowTextW(c.c_void_p(hwnd), title, 128)
    if (
        not pid.value
        or pid.value != os.getppid()
        or title.value != "Orbit 42 · QA " + data["id"]
    ):
        raise RuntimeError("No test editor")
    io.pin()
    if io.target != hwnd:
        raise Changed()
    # Limit this test to the fixed field owned by the parent process.
    session = Session(
        {
            "goal": "Orbit 42",
            "agent": "Orbit",
            "model": "Local QA",
            "provider": "Offline",
            "pt": False,
        },
        io,
    )
    session.screen = app.screenAt(QPoint(*data["center"]))
    session.place()
    outcome = []

    def update(event, **kwargs):
        print(event, flush=True)
        if event == "frame":
            if not kwargs.get("data", "").startswith("iVBORw0KGgo"):
                raise Changed()
            if "acted" in outcome:
                outcome.append("checked")
                session.after(
                    100,
                    lambda: session.bar.findChild(
                        computer_session.QPushButton, "stop"
                    ).click(),
                )
            else:
                session.after(
                    100,
                    lambda: session.propose(
                        json.dumps(
                            {"op": "type", "text": "Orbit 42", "x": 500, "y": 500}
                        )
                    ),
                )
        elif event == "review":
            session.after(400, session.go.click)
        elif event == "acted":
            outcome.append("acted")

    computer_session.emit = update
    session.start()

    def choose():
        io.check()
        session.phase = "select"
        session.go.hide()
        session.region = computer_session.Region(session)
        session.region.show()
        session.bar.raise_()

        def select_field():
            io.check()
            center = QPoint(*data["center"]) - session.screen.geometry().topLeft()
            QTest.mousePress(
                session.region, Qt.LeftButton, pos=center - QPoint(146, 32)
            )
            QTest.mouseRelease(
                session.region, Qt.LeftButton, pos=center + QPoint(146, 32)
            )

        session.after(240, select_field)

    session.after(400, choose)
    session.after(6500, session.finish)
    app.exec()
    if outcome != ["acted", "checked"]:
        raise RuntimeError("No confirmed test run")


def fixture():
    field = QLineEdit()
    field.setFixedSize(500, 130)
    field.setPlaceholderText("Orbit · Teste local (Esc para cancelar)")
    field.setStyleSheet(
        "font-size:20px; padding:16px; background:white; color:#252840;"
    )
    esc = QShortcut(QKeySequence("Escape"), field)
    esc.activated.connect(field.close)
    token = uuid.uuid4().hex
    field.setWindowTitle("Orbit 42 · QA " + token)
    field.move(app.primaryScreen().availableGeometry().center() - QPoint(250, 50))
    field.show()
    field.raise_()
    field.activateWindow()
    field.setFocus()
    QTest.qWait(650)
    if not field.isActiveWindow() or not field.isVisible():
        raise RuntimeError("Test editor not in foreground")
    center = field.mapToGlobal(field.rect().center())
    p = subprocess.Popen(
        [sys.executable, "-B", __file__, "--fixture-controller"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    try:
        p.stdin.write(
            (
                json.dumps(
                    {
                        "window": int(field.winId()),
                        "center": [center.x(), center.y()],
                        "id": token,
                    }
                )
                + "\n"
            ).encode()
        )
        p.stdin.close()
        until = time.monotonic() + 10
        while p.poll() is None and field.isVisible() and time.monotonic() < until:
            QTest.qWait(35)
        if p.poll() is None:
            raise RuntimeError("Closed or timed out")
        output = p.stdout.read().decode(errors="replace")
        print(output[-550:])
        if p.returncode != 0 or field.text() != "Orbit 42" or "stopped" not in output:
            raise RuntimeError("Unconfirmed result")
        print(
            "Windows native fixture verified click, typing, post-action capture and Stop"
        )
        QTest.qWait(480)
    finally:
        if p.poll() is None:
            p.terminate()
            p.wait(timeout=5)
        field.close()


if __name__ == "__main__":
    if sys.platform != "win32":
        raise SystemExit("Windows required")
    app = QApplication([])
    app.setQuitOnLastWindowClosed(False)
    if sys.argv[1:] == ["--visible-test"]:
        fixture()
    elif sys.argv[1:] == ["--fixture-controller"]:
        controller()
    else:
        raise SystemExit(
            "This moves your mouse and types into a temporary test field. Explicit --visible-test required."
        )
