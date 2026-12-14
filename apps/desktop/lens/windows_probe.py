"""Exercise Windows WM_PRINTCLIENT on our own hidden calendar only, then point and crop.
Test dependencies: pywin32 and the Lens development environment.
"""
import base64
import os
import sys
from pathlib import Path

if sys.platform != "win32":
    raise SystemExit("Use the native Windows test host")

import win32api
import win32con
import win32gui
import win32ui
from PySide6.QtCore import QPoint, Qt
from PySide6.QtGui import QImage
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication
import native
from orbit_lens import Panel


def calendar(width, height):
    # This function cannot receive a foreign window handle.
    def paint(hwnd, msg, hdc, flags):
        if msg in (0x317, 0x318):  # WM_PRINT or WM_PRINTCLIENT
            win32gui.FillRect(hdc, (0, 0, width, height), win32gui.GetStockObject(0))
            win32gui.SetBkMode(hdc, win32con.TRANSPARENT)
            for x, color, label, hours in [
                (72, (202, 221, 255), "Launch review", "14:30 - 15:45"),
                (404, (250, 160, 162), "Do not send", "08:00 - 09:00"),
            ]:
                brush = win32gui.CreateSolidBrush(win32api.RGB(*color))
                win32gui.FillRect(hdc, (x, 134, x + 312, 242), brush)
                win32gui.DeleteObject(brush)
                for y, text in ((151, label), (194, hours)):
                    win32gui.DrawText(hdc, text, -1, (x + 18, y, x + 295, y + 36), 0)
            return 1
        return win32gui.DefWindowProc(hwnd, msg, hdc, flags)

    kind = win32gui.WNDCLASS()
    kind.lpszClassName = "OrbitLensCalendarTest"
    kind.hInstance = win32api.GetModuleHandle(None)
    kind.lpfnWndProc = paint
    atom = win32gui.RegisterClass(kind)
    hwnd = win32gui.CreateWindow(atom, "Orbit fixture", win32con.WS_POPUP,
                                 0, 0, width, height, 0, 0, kind.hInstance, None)
    handle = win32gui.GetDC(hwnd)
    dc = win32ui.CreateDCFromHandle(handle)
    target = dc.CreateCompatibleDC()
    bmp = win32ui.CreateBitmap()
    bmp.CreateCompatibleBitmap(dc, width, height)
    old = target.SelectObject(bmp)
    font = win32ui.CreateFont({"name": "Segoe UI", "height": -25, "weight": 600})
    original = target.SelectObject(font)
    try:
        if not win32gui.SendMessage(hwnd, 0x318, target.GetSafeHdc(), 4):
            raise RuntimeError("WM_PRINTCLIENT unavailable")
        data = bmp.GetBitmapBits(True)
        return QImage(data, width, height, QImage.Format_RGB32).copy()
    finally:
        target.SelectObject(original)
        target.SelectObject(old)
        win32gui.DeleteObject(bmp.GetHandle())
        target.DeleteDC()
        win32gui.ReleaseDC(hwnd, handle)
        win32gui.DestroyWindow(hwnd)
        win32gui.UnregisterClass(atom, kind.hInstance)


def probe():
    # The fixture is a real HWND. Keep the selector off the operator's desktop.
    os.environ["QT_QPA_PLATFORM"] = "offscreen"
    app = QApplication([])
    screen = app.primaryScreen()
    size = screen.geometry().size()
    image = calendar(size.width(), size.height())
    if image.pixelColor(100, 146).blue() != 255 or image.pixelColor(440, 146).blue() >= 200:
        raise RuntimeError(f"Fixture capture mismatch {image.pixelColor(100,146).name()} {image.pixelColor(440,146).name()}")
    try:
        binding = native.Windows(lambda: None, False)
    except OSError as error:
        print("Global shortcut unavailable", error)
    else:
        binding.close()
        print("Global shortcut registered and released")
    panel = Panel(testing=True)
    panel.monitor = screen
    panel.display(image)
    QTest.qWait(60)
    overlay = panel.overlay
    QTest.mouseMove(overlay, QPoint(240, 181))
    QTest.qWait(300)
    QTest.mouseClick(overlay, Qt.LeftButton, pos=QPoint(240, 181))
    app.processEvents()
    box = panel.target
    if not panel.png or not box.contains(QPoint(93, 152)) or box.right() >= 404 or box.bottom() > 260:
        raise RuntimeError(f"Unexpected capture bounds {box}")
    data = base64.b64decode(panel.png, validate=True)
    if len(sys.argv) == 2:
        out = Path(sys.argv[1])
        if out.suffix != ".png":
            raise ValueError("Expected a new PNG fixture path")
        with out.open("xb") as f:
            f.write(data)
    QTest.keyClick(panel, Qt.Key_Escape)
    if panel.png or panel.crop or panel.history:
        raise RuntimeError("Private data retained after dismissal")
    print("Win32 fixture, Qt crop and dismissal passed", box)


if __name__ == "__main__":
    probe()
