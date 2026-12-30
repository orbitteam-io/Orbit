"""Windows UIA / macOS AX probe against only this process's synthetic native widget."""

import base64
import json
from unittest.mock import Mock, patch
from pathlib import Path
import subprocess
import sys
import time

from PySide6.QtCore import QPoint, QRect, Qt, QTimer
from PySide6.QtGui import QColor, QImage, QPainter
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication, QPushButton, QWidget

import native


class Fixture(QWidget):
    def __init__(self):
        super().__init__()
        self.setWindowFlag(Qt.WindowStaysOnTopHint, True)
        self.setWindowTitle("Orbit Lens UIA fixture")
        self.setFixedSize(420, 220)
        self.card = QPushButton("Synthetic calendar card", self)
        self.card.setAccessibleName("Synthetic calendar card")
        self.card.setGeometry(80, 70, 260, 64)

    def paintEvent(self, _):
        painter = QPainter(self)
        painter.fillRect(self.rect(), QColor("#f5f7ff"))
        painter.fillRect(QRect(25, 25, 370, 170), QColor("#dfe6ff"))


def fixture():
    app = QApplication.instance() or QApplication([])
    fixture = Fixture()
    screen = app.primaryScreen()
    area = screen.availableGeometry()
    fixture.move(area.center() - fixture.rect().center())
    fixture.show()
    fixture.raise_()
    fixture.activateWindow()
    if not QTest.qWaitForWindowExposed(fixture, 5000):
        raise RuntimeError("Synthetic UIA fixture was not exposed")
    QTest.qWait(250)
    ratio = screen.devicePixelRatio()
    center = fixture.card.mapToGlobal(fixture.card.rect().center())
    origin = screen.geometry().topLeft()
    physical = center * ratio if sys.platform == "darwin" else (center - origin) * ratio + origin
    top = fixture.mapToGlobal(QPoint())
    # Render the widget itself. No part of the user's desktop is captured.
    from PySide6.QtCore import QBuffer, QIODevice
    buffer = QBuffer()
    buffer.open(QIODevice.WriteOnly)
    fixture.grab().save(buffer, "PNG")
    print(
        json.dumps(
            {"png": base64.b64encode(buffer.data()).decode(), "ratio": ratio, "left": top.x(), "top": top.y(), "qx": center.x(), "qy": center.y(), "x": physical.x(), "y": physical.y(), "width": fixture.card.width() * ratio, "height": fixture.card.height() * ratio}
        ),
        flush=True,
    )
    QTimer.singleShot(10_000, app.quit)
    return app.exec()


def probe():
    if sys.platform not in ("win32", "darwin"):
        print("Windows UIA / macOS AX probe skipped", sys.platform)
        return 0
    if sys.platform == "darwin":
        import mac_ax
        if not mac_ax.trusted():
            raise RuntimeError("The macOS fixture requires Accessibility for the Python test host")
    from orbit_lens import PointBadge, PointDaemon
    app = QApplication.instance() or QApplication([])
    child = subprocess.Popen(
        [sys.executable, str(Path(__file__).resolve()), "--fixture"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        line = child.stdout.readline()
        target = json.loads(line)
        screen = Mock()
        screen.geometry.return_value = QRect(target["left"], target["top"], 420, 220)
        screen.devicePixelRatio.return_value = target["ratio"]
        screen.grabWindow.return_value.toImage.return_value = QImage.fromData(base64.b64decode(target["png"]))
        daemon = PointDaemon(testing=True)
        daemon.testing = False
        point = QPoint(target["qx"], target["qy"])
        daemon.gesture.update("held", point, 1.0)
        daemon.badge = PointBadge()
        daemon.badge.trace([point])
        daemon.badge.show()
        with patch("orbit_lens.QCursor.pos", return_value=point):
            for _ in range(10):
                daemon.request_target(point)
                for _ in range(12):
                    time.sleep(0.02)
                    app.processEvents()
                    if not daemon.targeting:
                        break
                if daemon.target:
                    break
            for _ in range(30):
                if daemon.target and daemon.target.get("name"):
                    break
                time.sleep(0.02)
                app.processEvents()
        if not daemon.target or daemon.target.get("name") != "Synthetic calendar card":
            raise RuntimeError("Live accessibility hover missed the synthetic card")
        daemon.hide_badge()
        daemon.final_target = daemon.target
        daemon.gesture.motion_latched = True
        daemon.gesture.bounds = QRect(point.x() - 100, point.y() - 70, 200, 140)
        with (
            patch("orbit_lens.QApplication") as qt,
            patch("native.emit_selection") as emit,
            patch("native.permission", return_value=True),
            patch("orbit_lens.capture_consent", return_value=True),
        ):
            qt.screenAt.return_value = screen
            qt.screens.return_value = app.screens()
            daemon.capture()
            screen.grabWindow.assert_called_once_with(0)
            crop = json.loads(emit.call_args.args[0])
            assert crop["event"] == "selection", crop["event"]
            assert crop["targetName"] == "Synthetic calendar card", crop
            image = QImage.fromData(base64.b64decode(crop["png"]))
            assert abs(image.width() - target["width"]) <= 2 and abs(image.height() - target["height"]) <= 2, image.size()
            bounds = (crop["x"], crop["y"], crop["anchorWidth"], crop["anchorHeight"])
            assert daemon.retained is not None
            daemon.answer("dismiss")
            assert daemon.retained is None
    finally:
        child.terminate()
        child.wait(timeout=5)
    if not bounds:
        raise RuntimeError("Windows UIA / macOS AX returned no synthetic element")
    left, top, width, height = bounds
    if not (left <= target["x"] <= left + width and top <= target["y"] <= top + height):
        raise RuntimeError(f"Windows UIA / macOS AX bounds missed the synthetic point: {bounds}")
    if width > target["width"] * 1.5 or height > target["height"] * 1.5:
        raise RuntimeError(f"Windows UIA / macOS AX selected the window instead of its control: {bounds}")
    print(sys.platform, "live highlight, final target and dismiss passed", tuple(round(value, 1) for value in bounds))
    return 0


if __name__ == "__main__":
    raise SystemExit(fixture() if "--fixture" in sys.argv else probe())
