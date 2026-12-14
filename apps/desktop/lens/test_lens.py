"""Run with python -m unittest. No real pixels, hotkeys, traffic or credentials."""

import os

os.environ["QT_QPA_PLATFORM"] = "offscreen"
import json
import unittest
from unittest.mock import patch
from PySide6.QtCore import QPoint, QRect, QSize, Qt, QObject, Signal
from PySide6.QtGui import QColor, QImage, QPainter
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication
from PySide6.QtNetwork import QNetworkReply
import assistant_api
from orbit_lens import Panel, Snapshot, anchor, smoke

app = QApplication.instance() or QApplication([])


def grid(scale=1):
    image = QImage(800 * scale, 600 * scale, QImage.Format_RGB32)
    image.fill(Qt.white)
    painter = QPainter(image)
    painter.scale(scale, scale)
    painter.fillRect(QRect(140, 75, 190, 60), QColor("#d5defe"))
    painter.fillRect(QRect(350, 75, 220, 60), QColor("#ff6677"))
    painter.setPen(Qt.black)
    painter.drawRect(120, 240, 180, 36)
    painter.end()
    return image


class TestTarget(unittest.TestCase):
    def test_smoke(self):
        self.assertEqual(smoke(), 0)

    def test_hit_and_neighbors(self):
        for scale in (1, 2):
            snap = Snapshot(grid(scale), QSize(800, 600))
            for pt in (QPoint(217, 99), QPoint(270, 127), QPoint(178, 258)):
                box = snap.point(pt)
                self.assertTrue(box.contains(pt))
                self.assertLess(box.right(), 350)
                self.assertLess(box.height(), 78)
                crop, encoded = snap.crop(box)
                self.assertEqual(crop.width(), box.width() * scale)
                self.assertTrue(encoded.startswith("iVBORw0KGgo"))

    def test_pointer_over_letters_finds_the_same_event_as_blank_space(self):
        for scale in (1, 1.25, 2):
            img = QImage(int(800 * scale), int(600 * scale), QImage.Format_RGB32)
            img.fill(Qt.white)
            paint = QPainter(img)
            paint.scale(scale, scale)
            paint.fillRect(QRect(100, 120, 210, 64), QColor("#cdd8fa"))
            paint.fillRect(QRect(320, 120, 210, 64), QColor("#de6060"))
            for y in (131, 155):
                for x in range(116, 213, 7):
                    paint.fillRect(QRect(x, y, 4, 10), QColor("#142039"))
            paint.end()
            snap = Snapshot(img, QSize(800, 600))
            for pos in [
                (268, 154),
                (135, 137),
                (180, 142),
                (140, 158),
                (278, 128),
                (290, 175),
            ]:
                box = snap.point(QPoint(*pos))
                self.assertTrue(box.contains(QPoint(118, 133)), (scale, pos, box))
                self.assertTrue(box.contains(QPoint(301, 176)), (scale, pos, box))
                self.assertLess(box.right(), 320)
                self.assertLessEqual(box.height(), 70)

    def test_negative_monitor(self):
        area = QRect(-1440, -100, 1440, 900)
        for box in (
            QRect(-90, 740, 80, 24),
            QRect(-1440, -70, 78, 60),
            QRect(-1010, 240, 430, 90),
        ):
            size = QSize(390, 270)
            panel = QRect(anchor(box, size, area), size)
            self.assertTrue(area.contains(panel))
            self.assertFalse(panel.intersects(box))

    def test_tiny_and_large(self):
        s = Snapshot(grid(4), QSize(800, 600))
        with self.assertRaises(ValueError):
            s.crop(QRect(0, 0, 3, 9))
        crop, encoded = s.crop(s.bounds)
        self.assertLessEqual(crop.width() * crop.height(), 3000000)
        self.assertLessEqual(len(encoded), 4000000)

    def test_payload(self):
        turns = [(str(i), "Answer") for i in range(7)]
        for cloud in (True, False):
            payload = assistant_api.payload(cloud, "vision", "image123", turns, "why?")
            refs = payload["input"] if cloud else payload["messages"][1:]
            self.assertEqual(len(refs), 7)
            self.assertEqual(refs[0]["content"], "4")
            self.assertEqual(json.dumps(payload).count("image123"), 1)
            if cloud:
                self.assertIs(payload["store"], False)


class Reply(QObject):
    finished = Signal()
    NetworkError = QNetworkReply.NetworkError

    def __init__(self, ok=True):
        super().__init__()
        self.ok = ok
        self.stopped = False

    def error(self):
        return (
            self.NetworkError.NoError
            if self.ok
            else self.NetworkError.ConnectionRefusedError
        )

    def bytesAvailable(self):
        return len(self.readAll())

    def readAll(self):
        return b'{"message":{"content":"<test>"}}'

    def abort(self):
        self.stopped = True
        self.finished.emit()


class TestInteraction(unittest.TestCase):
    def setUp(self):
        self.panel = Panel(testing=True)
        self.panel.monitor = app.primaryScreen()
        self.panel.display(grid())
        self.overlay = self.panel.overlay
        self.sender = patch.object(assistant_api, "post")
        self.post = self.sender.start()
        self.reply = Reply()
        self.post.return_value = QObject(), self.reply

    def tearDown(self):
        self.sender.stop()
        self.panel.clear()
        self.panel.hide()
        self.panel.deleteLater()
        app.processEvents()

    def click(self):
        QTest.mouseClick(self.overlay, Qt.LeftButton, pos=QPoint(216, 136))
        self.assertTrue(self.panel.png)
        self.assertIsNone(self.panel.overlay)
        self.post.assert_not_called()

    def test_click_enter_follow_up(self):
        self.click()
        self.panel.question.setText("why?")
        QTest.keyClick(self.panel.question, Qt.Key_Return)
        self.post.assert_called_once()
        self.assertIn(self.panel.png, json.dumps(self.post.call_args.args[-1]))
        self.reply.finished.emit()
        self.assertEqual(self.panel.history, [("why?", "<test>")])
        self.assertIn("&lt;test&gt;", self.panel.render())
        self.panel.question.setText("again")
        self.post.return_value = QObject(), Reply()
        self.panel.send()
        self.assertEqual(self.post.call_args.args[-1]["messages"][1]["content"], "why?")
        self.panel.reset()
        self.assertFalse(self.panel.history)
        self.assertFalse(self.panel.png)

    def test_failure_and_retry(self):
        self.click()
        self.reply.ok = False
        self.panel.question.setText("why?")
        self.panel.send()
        self.reply.finished.emit()
        self.assertFalse(self.panel.history)
        self.assertEqual(self.panel.question.text(), "why?")
        self.assertTrue(self.panel.setting.isVisible())

    def test_stop_ignores_late_reply(self):
        self.click()
        self.panel.question.setText("why?")
        self.panel.send()
        self.panel.submit.click()
        self.assertTrue(self.reply.stopped)
        self.reply.finished.emit()
        self.assertFalse(self.panel.history)

    def test_reverse_drag(self):
        QTest.mousePress(self.overlay, Qt.LeftButton, pos=QPoint(260, 160))
        QTest.mouseRelease(self.overlay, Qt.LeftButton, pos=QPoint(140, 70))
        self.assertEqual(self.panel.target.size(), QSize(121, 91))
        self.post.assert_not_called()
        QTest.keyClick(self.panel, Qt.Key_Escape)
        self.assertFalse(self.panel.png)

    def test_cancel(self):
        QTest.keyClick(self.overlay, Qt.Key_Escape)
        self.assertIsNone(self.overlay.frame)
        self.assertIsNone(self.panel.overlay)
        self.post.assert_not_called()

    def test_takeover_not_automatic(self):
        with patch("native.register", side_effect=PermissionError("denied")):
            self.panel.testing = False
            with patch("orbit_lens.QSettings"):
                self.panel.bind(0)
        self.assertIsNone(self.panel.key)
        self.assertTrue(self.panel.pick_btn.isEnabled())
        self.overlay.cancel()


class NetworkTest(unittest.TestCase):
    def test_loopback_only(self):
        from http.server import BaseHTTPRequestHandler, HTTPServer
        from threading import Thread
        from PySide6.QtCore import QUrl

        calls = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_POST(self):
                calls.append(
                    json.loads(self.rfile.read(int(self.headers["content-length"])))
                )
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"message":{"content":"synthetic reply"}}')

        p = Panel(testing=True)
        box = QRect(140, 75, 190, 60)
        p.chosen(box, app.primaryScreen(), *Snapshot(grid(), QSize(800, 600)).crop(box))
        with HTTPServer(("127.0.0.1", 0), Handler) as httpd:
            thread = Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            try:

                def url(s):
                    self.assertEqual(s, "http://127.0.0.1:11434/api/chat")
                    return QUrl(f"http://127.0.0.1:{httpd.server_port}/api/chat")

                with patch("assistant_api.QUrl", url):
                    p.question.setText("what?")
                    p.send()
                    for i in range(200):
                        if not p.reply:
                            break
                        QTest.qWait(10)
                self.assertEqual(p.history, [("what?", "synthetic reply")])
                self.assertEqual(calls[0]["messages"][-1]["images"], [p.png])
                self.assertFalse(p.transcript.isHidden())
            finally:
                httpd.shutdown()
                p.clear()
                p.hide()
                p.deleteLater()
