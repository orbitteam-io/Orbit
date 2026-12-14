"""Local checks using a synthetic widget or an isolated Linux Xvfb server."""

import argparse
import os
from pathlib import Path
import sys

from PySide6.QtCore import QEvent, QPoint, QPointF, QRect, Qt
from PySide6.QtGui import QColor, QMouseEvent, QPainter
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication, QWidget

import native
from orbit_lens import Panel


class Calendar(QWidget):
    def paintEvent(self, event):
        painter = QPainter(self)
        painter.fillRect(self.rect(), Qt.white)
        painter.fillRect(QRect(100, 120, 210, 64), QColor("#cdd8fa"))
        painter.fillRect(QRect(320, 120, 210, 64), QColor("#de6060"))
        painter.setPen(Qt.black)
        painter.drawText(116, 141, "Launch review")
        painter.drawText(116, 166, "11:00 - 12:00")
        painter.end()


def isolated_x11():
    # Require a disposable, network-isolated X server. Never use a host display.
    if not sys.platform.startswith("linux") or not Path("/.dockerenv").exists():
        return False
    display = os.environ.get("DISPLAY", "")
    if not display.startswith(":") or not display[1:].isdigit():
        return False
    if {dev.name for dev in Path("/sys/class/net").iterdir()} != {"lo"}:
        return False
    for cmd in Path("/proc").glob("[0-9]*/cmdline"):
        try:
            args = cmd.read_bytes().split(b"\0")
        except OSError:
            continue
        if os.path.basename(args[0]) == b"Xvfb" and display.encode() in args:
            return True
    return False


def wait_for_hover(check):
    for _ in range(60):
        QTest.qWait(25)
        if check():
            return True
    return False


def probe(xvfb=False):
    if xvfb and not isolated_x11():
        raise RuntimeError("Requires a disposable, offline Linux Xvfb container")
    os.environ["QT_QPA_PLATFORM"] = "xcb" if xvfb else "offscreen"
    app = QApplication([])
    if app.platformName() != os.environ["QT_QPA_PLATFORM"]:
        raise RuntimeError("Unexpected window system")
    fixture = Calendar()
    fixture.setWindowFlags(Qt.FramelessWindowHint)
    screen = app.primaryScreen()
    fixture.setGeometry(screen.geometry())
    fixture.show()
    if not QTest.qWaitForWindowExposed(fixture, 5000):
        raise RuntimeError("No visible test window")
    QTest.qWait(150)
    image = (
        screen.grabWindow(int(fixture.winId())) if xvfb else fixture.grab()
    ).toImage()
    if image.isNull():
        raise RuntimeError("Native window capture failed")
    panel = Panel(testing=True)
    panel.monitor = screen
    panel.display(image)
    overlay = panel.overlay
    if not overlay or not QTest.qWaitForWindowExposed(overlay, 5000):
        raise RuntimeError("Selector did not appear")
    def hover(pos):
        if xvfb:
            QTest.mouseMove(overlay, pos)
        else:
            # No system pointer exists on the offscreen Qt platform.
            event = QMouseEvent(
                QEvent.MouseMove, QPointF(pos), QPointF(overlay.mapToGlobal(pos)),
                Qt.NoButton, Qt.NoButton, Qt.NoModifier
            )
            QApplication.sendEvent(overlay, event)

    point = QPoint(268, 154)
    hover(QPoint(426, 154))
    if not wait_for_hover(lambda: overlay.rect_pick.contains(QPoint(425, 150))):
        raise RuntimeError("Hover missed the second event")
    hover(point)
    if not wait_for_hover(
        lambda: overlay.rect_pick.contains(QPoint(119, 140))
        and overlay.rect_pick.right() < 320
    ):
        raise RuntimeError("Hover did not move to the first event")
    QTest.mouseClick(overlay, Qt.LeftButton, pos=point)
    app.processEvents()
    if not panel.png or panel.overlay is not None or not panel.question.isVisible():
        raise RuntimeError("Click did not open the composer")
    box = panel.target.translated(-screen.geometry().topLeft())
    if not box.contains(QPoint(119, 140)) or box.right() >= 320 or box.height() > 85:
        raise RuntimeError(f"Wrong item selected: {box}")
    QTest.keyClick(panel, Qt.Key_Escape)
    if panel.png or panel.history or panel.crop:
        raise RuntimeError("Escape left the crop active")
    panel.hide()
    fixture.close()
    if xvfb:
        binding = native.register(lambda: None)
        binding.close()
        print("Native X11 fixture capture and shortcut registration passed")
    print("Hover, selection and dismissal passed", sys.platform, app.platformName())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--isolated-xvfb", action="store_true")
    probe(parser.parse_args().isolated_xvfb)
