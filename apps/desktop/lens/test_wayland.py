"""No compositor, D-Bus session or host input needed."""

import unittest
from unittest.mock import Mock
from PySide6.QtCore import QPoint, QRect

from computer_input import Changed
from computer_wayland import Wayland, monitor, keysym


class TestWayland(unittest.TestCase):
    def test_single_monitor_and_both_device_grants_are_required(self):
        stream = (24, {"size": [1920, 1080], "source_type": 1})
        self.assertEqual(monitor(3, [stream], (1920, 1080)), 24)
        for mask, streams in [(1, [stream]), (3, []), (3, [stream, stream]),
                              (3, [(24, {"size": [1920, 1080], "source_type": 2})]),
                              (3, [(24, {"size": [960, 540], "source_type": 1})])]:
            with self.assertRaises(PermissionError):
                monitor(mask, streams, (1920, 1080))

    def test_unicode_keysyms_and_control_rejection(self):
        self.assertEqual(keysym("á"), 225)
        self.assertEqual(keysym("界"), 0x0100754C)
        for invalid in ("", "ab", chr(13), chr(0x202e)):
            with self.assertRaises(ValueError):
                keysym(invalid)

    def fixture(self):
        portal = Mock()
        portal.closed.is_set.return_value = False
        portal.focus.return_value = (":1.11", "/window/1")
        io = Wayland(portal)
        io.pin()
        io.area = QRect(100, 100, 500, 200)
        return io, portal

    def test_session_close_and_window_change_stop_input(self):
        for closed in [True, False]:
            io, portal = self.fixture()
            io.point(QPoint(150, 120))
            portal.closed.is_set.return_value = closed
            if not closed:
                portal.focus.return_value = (":1.11", "/window/2")
            with self.assertRaises(Changed):
                io.mouse(0)
            portal.button.assert_not_called()

    def test_no_motion_outside_crop_and_no_modifiers(self):
        io, portal = self.fixture()
        with self.assertRaises(Changed):
            io.point(QPoint(10, 30))
        portal.move.assert_not_called()
        with self.assertRaises(ValueError):
            io.key("enter")
        portal.press.assert_not_called()
        io.point(QPoint(140, 120))
        io.mouse(0, "right_click")
        portal.button.assert_called_once_with(273)
        io.key("tab")
        portal.press.assert_called_once_with(0xff09)
        io.close()
        portal.close.assert_called_once()


    def test_portal_keeps_only_the_reviewed_crop(self):
        from computer_wayland import Portal
        from PySide6.QtCore import QBuffer, QIODevice
        from PySide6.QtGui import QImage
        from unittest.mock import patch
        import threading

        image = QImage(100, 80, QImage.Format_RGB32)
        image.fill(0xff334455)
        content = QBuffer()
        content.open(QIODevice.WriteOnly)
        self.assertTrue(image.save(content, "PNG"))
        portal = Portal.__new__(Portal)
        portal.closed = threading.Event()
        portal.size = (100, 80)
        portal.node = 111
        portal.open_stream = Mock(return_value="stream")
        portal.call = Mock(return_value=123)
        with patch("computer_wayland.os.close") as close, patch("computer_wayland.subprocess.run") as run:
            run.return_value.stdout = bytes(content.data())
            cropped = portal.capture(QRect(10, 15, 55, 60))
            self.assertEqual((cropped.width(), cropped.height()), (55, 60))
            self.assertEqual(run.call_args.kwargs["pass_fds"], (123,))
            for area in [QRect(-1, 15, 55, 60), QRect(10, 10, 100, 80)]:
                with self.assertRaises(Changed):
                    portal.capture(area)
            portal.closed.set()
            with self.assertRaises(Changed):
                portal.capture(QRect(5, 5, 50, 50))
            self.assertEqual(close.call_count, 4)


class TestPortalTransport(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        import asyncio
        import threading
        from computer_wayland import Portal
        try:
            import dbus_next
        except ImportError:
            self.skipTest("Linux D-Bus dependency")
        self.portal = p = Portal.__new__(Portal)
        p.loop = asyncio.get_running_loop()
        p.closed = threading.Event()
        p.pending = {}
        p.sessions = ["/session/stop", "/session/desktop"]
        p.owner = ":1.56"
        p.bus = Mock(unique_name=":1.101")
        p.remote = p.sessions[1]
        p.node = 15

    async def test_request_denied_and_success_with_immediate_response(self):
        from dbus_next import Message, MessageType, Variant
        from computer_wayland import REMOTE, ROOT, PREFIX
        p = self.portal

        async def reply(msg):
            msg.serial = 1
            msg._marshall()
            token = msg.body[-1]["handle_token"].value
            path = ROOT + "/request/1_101/" + token
            signal = Message(path=path, message_type=MessageType.SIGNAL, sender=p.owner,
                             interface=PREFIX + "Request", member="Response", signature="ua{sv}",
                             body=[status, {"devices": Variant("u", 3)}])
            p.signal(signal)
            return Message.new_method_return(msg, "o", [path])

        p.bus.call = reply
        for status in [1, 0]:
            req = p.request(REMOTE, "Start", "os", [p.remote, ""])
            if status:
                with self.assertRaises(PermissionError):
                    await req
            else:
                self.assertEqual((await req)["devices"], 3)
            self.assertFalse(p.pending)

    async def test_stop_invalidates_queued_input(self):
        from dbus_next import Message, MessageType
        from computer_wayland import SHORTCUTS
        p = self.portal
        events = []

        async def reply(msg):
            msg.serial = 1
            msg._marshall()
            events.append((msg.member, msg.signature, msg.body[-1]))
            return Message.new_method_return(msg)

        p.bus.call = reply
        await p.notify("PointerMotionAbsolute", "udd", 15, 3.0, 4.0)
        await p.pulse("KeyboardKeysym", 65)
        self.assertEqual(events, [("NotifyPointerMotionAbsolute", "oa{sv}udd", 4.0),
                                  ("NotifyKeyboardKeysym", "oa{sv}iu", 1),
                                  ("NotifyKeyboardKeysym", "oa{sv}iu", 0)])
        stop = Message(path="/desktop", sender=":1.8", message_type=MessageType.SIGNAL,
                       interface=SHORTCUTS, member="Activated", signature="osta{sv}",
                       body=[p.sessions[0], "orbit-stop", 1, {}])
        p.signal(stop)
        self.assertFalse(p.closed.is_set())
        stop.sender = p.owner
        p.signal(stop)
        with self.assertRaises(Changed):
            await p.pulse("PointerButton", 272)
        self.assertEqual(len(events), 3)
