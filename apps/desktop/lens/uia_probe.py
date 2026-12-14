"""Windows UIA probe against only this process's synthetic native widget."""

import base64
import json
from unittest.mock import Mock, patch
from pathlib import Path
import subprocess
import sys

from PySide6.QtCore import QPoint, QRect, QTimer
from PySide6.QtGui import QColor, QImage, QPainter
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication, QPushButton, QWidget

import native


class Fixture(QWidget):
    def __init__(self):
        super().__init__()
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
    physical = (center - origin) * ratio + origin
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
    if sys.platform != "win32":
        print("Windows UIA probe skipped", sys.platform)
        return 0
    from orbit_lens import PointDaemon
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
        with (
            patch("orbit_lens.QApplication") as qt,
            patch("orbit_lens.QCursor") as cursor,
            patch("native.point_state", side_effect=["held", "off"]),
            patch("native.emit_selection") as emit,
            patch("orbit_lens.capture_consent", return_value=True),
        ):
            qt.screenAt.return_value = screen
            cursor.pos.return_value = QPoint(target["qx"], target["qy"])
            daemon.poll()
            QTest.qWait(440)
            daemon.poll()
            emit.assert_called_once_with(b'{"event":"release"}\n')
            screen.grabWindow.assert_not_called()
            daemon.answer("capture")
            for _ in range(50):
                QTest.qWait(20)
                if emit.call_count > 1:
                    break
            screen.grabWindow.assert_called_once_with(0)
            crop = json.loads(emit.call_args.args[0])
            assert crop["event"] == "selection", crop["event"]
            image = QImage.fromData(base64.b64decode(crop["png"]))
            assert abs(image.width() - target["width"]) <= 2 and abs(image.height() - target["height"]) <= 2, image.size()
            bounds = (crop["x"], crop["y"], crop["anchorWidth"], crop["anchorHeight"])
    finally:
        child.terminate()
        child.wait(timeout=5)
    if not bounds:
        raise RuntimeError("Windows UIA returned no synthetic element")
    left, top, width, height = bounds
    if not (left <= target["x"] <= left + width and top <= target["y"] <= top + height):
        raise RuntimeError(f"Windows UIA bounds missed the synthetic point: {bounds}")
    if width > target["width"] * 1.5 or height > target["height"] * 1.5:
        raise RuntimeError(f"Windows UIA selected the window instead of its control: {bounds}")
    print("Windows UIA synthetic element bounds passed", tuple(round(value, 1) for value in bounds))
    return 0


if __name__ == "__main__":
    raise SystemExit(fixture() if "--fixture" in sys.argv else probe())
