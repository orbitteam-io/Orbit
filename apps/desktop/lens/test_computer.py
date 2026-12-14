"""No display, real pointer, credentials, model traffic or clipboard."""

import os
import sys

os.environ["QT_QPA_PLATFORM"] = "offscreen"
import unittest
import json
from unittest.mock import patch, Mock
from PySide6.QtCore import QRect
from PySide6.QtGui import QImage
from PySide6.QtWidgets import QApplication
from computer_session import Session, point, parse_proposal
from computer_input import Changed

app = QApplication.instance() or QApplication([])


class TestComputer(unittest.TestCase):
    def test_strict_single_proposal(self):
        for obj in [
            {"op": "type", "text": "example", "x": 0, "y": 1},
            {"op": "click", "x": 980, "y": 999},
            {"op": "double_click", "x": 341, "y": 698},
            {"op": "right_click", "x": 0, "y": 0},
            {"op": "drag", "x": 1, "y": 3, "toX": 102, "toY": 78},
            {"op": "wait"},
            {"op": "key", "key": "tab"},
            {"op": "move", "x": 120, "y": 240},
            {"op": "scroll", "x": 223, "y": 540, "delta": -2},
            {"op": "done", "text": "Complete"},
            {"op": "handoff", "text": "Review"},
        ]:
            self.assertEqual(parse_proposal(json.dumps(obj)), obj)
            with self.assertRaises(ValueError):
                parse_proposal(json.dumps({**obj, "extra": "more"}))
        for raw in ['{"op":"move","x":0,"x":5,"y":4}', "[]", "null", "not a command"]:
            with self.assertRaises(ValueError):
                parse_proposal(raw)
        for data in [
            dict(op="click", x=True, y=0),
            dict(op="type", text="abc\n", x=5, y=5),
            dict(op="key", text="enter"),
            dict(op="drag", x=0, y=10, toX=-1, toY=200),
            dict(op="wait", delay=0),
            dict(op="key", key="enter"),
            dict(op="key", key="ctrl+s"),
            dict(op="shell"),
            dict(op="type", text="\u202ex", x=0, y=8),
            dict(op="move", x=1000, y=20),
            dict(op="scroll", x=400, y=500, delta=20),
        ]:
            with self.assertRaises(ValueError):
                parse_proposal(json.dumps(data))

    def test_labels_reveal_no_titles_or_paths(self):
        from computer_safety import clean_app_name

        self.assertEqual(clean_app_name("msedge.exe"), "Edge")
        self.assertEqual(clean_app_name("Google Chrome.app"), "Chrome")
        for label in (
            None,
            "/usr/bin/editor",
            "a  b",
            "private: mail",
            "Confidential forecast",
            "quarterly.xlsx",
            "Invoice - 11.pdf",
            "x\u202ey",
            "one two three four",
        ):
            self.assertEqual(clean_app_name(label), "")

    def test_leaked_tool_syntax_refused_before_input(self):
        for text in ["<tool_call>bad</tool_call>", "x</invoke>y", "draft</tool_call>", "x</ANTML:INVOKE>  ", "x</text></text>"]:
            with self.assertRaises(ValueError):
                parse_proposal(json.dumps(dict(op="type", x=100, y=200, text=text)))
        for text in ["<text>title</text>", "A & B", "Example</span>"]:
            self.assertEqual(
                parse_proposal(json.dumps(dict(op="type", x=100, y=200, text=text)))[
                    "text"
                ],
                text,
            )

    @patch("computer_session.emit")
    def test_uncertain_click_returns_control_even_after_focus_loss(self, emit):
        obj = self.session()
        obj.propose('{"op":"click","x":200,"y":200}')
        obj.io.mouse.side_effect = lambda *args: setattr(
            obj.io.check, "side_effect", Changed()
        )
        obj.guard(obj.advance)
        obj.io.mouse.assert_called_once_with(0, "click")
        self.assertEqual(emit.call_args.args[0], "handoff")
        self.assertIn("did not repeat", emit.call_args.kwargs["text"])

    @patch("computer_session.emit")
    def test_extended_click_requires_review_and_no_duplicate(self, emit):
        for kind in ("right_click", "double_click"):
            obj = self.session()
            obj.automatic = True
            action = json.dumps(dict(op=kind, x=450, y=300))
            obj.propose(action)
            self.assertEqual(obj.phase, "review")
            self.assertFalse(obj.automatic)
            obj.io.mouse.assert_not_called()
            obj.advance()
            obj.waiting = True
            obj.propose(action)
            obj.io.mouse.assert_called_once_with(0, kind)
            self.assertEqual(emit.call_args.args[0], "handoff")

    @patch("computer_session.emit")
    def test_return_to_unchanged_target_does_not_repeat_a_click(self, emit):
        obj = self.session()
        for x in [200, 790, 202]:
            obj.waiting = True
            obj.propose(json.dumps(dict(op="click", x=x, y=310)))
            if not obj.closed:
                obj.advance()
        self.assertEqual(obj.io.mouse.call_count, 2)
        self.assertEqual(emit.call_args.args[0], "handoff")

    @patch("computer_session.emit")
    def test_portal_requires_manual_crop_consent_and_drops_revoked_frame(self, emit):
        for revoked in (True, False):
            obj = self.session()
            obj.portal = Mock()
            obj.portal.closed.is_set.return_value = False
            obj.waiting = False
            obj.observe()
            self.assertFalse(obj.waiting)
            self.assertEqual(obj.phase, "share")
            self.assertFalse(any(e.args[0] == "frame" for e in emit.call_args_list))
            obj.portal.closed.is_set.return_value = revoked
            obj.guard(obj.advance)
            self.assertEqual(obj.waiting, not revoked)
            self.assertEqual(emit.call_args.args[0], "stopped" if revoked else "frame")
            obj.finish()
            emit.reset_mock()

    def test_points_stay_inside_negative_monitor(self):
        area = QRect(-1856, -44, 1740, 660)
        for x in [0, 1, 50, 111, 339, 500, 999]:
            for y in [0, 18, 400, 500, 998, 999]:
                self.assertTrue(area.contains(point(area, dict(x=x, y=y))))

    def session(self):
        io = Mock(spec=["close", "check", "check_pointer", "point", "mouse", "type_char"])
        obj = Session(
            dict(
                pt=False, agent="Test", model="Fixture", provider="Fake", goal="Example"
            ),
            io,
        )
        obj.waiting = True
        obj.rect = QRect(80, 400, 400, 240)
        obj.frame = QImage(400, 240, QImage.Format_RGB32)
        obj.frame.fill(0xFFFEFEFE)
        obj.after = Mock()
        obj.grab = Mock(return_value=obj.frame.copy())
        return obj

    @patch("computer_session.emit")
    def test_no_click_before_review_and_cancel_drops_late_answer(self, emit):
        obj = self.session()
        obj.propose('{"op":"click","x":200,"y":310}')
        obj.io.mouse.assert_not_called()
        obj.io.point.assert_not_called()
        self.assertEqual(obj.phase, "review")
        obj.finish()
        obj.guard(obj.advance)
        obj.guard(lambda: obj.propose('{"op":"move","x":1,"y":1}'))
        obj.io.point.assert_not_called()
        self.assertEqual(emit.call_args.args[0], "stopped")

    @patch("computer_session.emit")
    def test_stale_frame_stops_click(self, emit):
        obj = self.session()
        obj.propose('{"op":"click","x":200,"y":310}')
        obj.grab.return_value.fill(0xFF0000FF)
        obj.guard(obj.advance)
        obj.io.mouse.assert_not_called()
        self.assertEqual(emit.call_args.args[0], "changed")

    @patch("computer_session.emit")
    def test_focus_change_and_partial_stop(self, emit):
        obj = self.session()
        obj.propose('{"op":"type","text":"Hi","x":200,"y":310}')
        obj.advance()
        obj.write_char(0)
        obj.finish()
        obj.guard(lambda: obj.write_char(1))
        obj.io.type_char.assert_called_once_with("H")
        obj = self.session()
        obj.io.check.side_effect = Changed()
        obj.bar.show()
        obj.guard(obj.watch)
        self.assertEqual(emit.call_args.args[0], "changed")

    @patch("computer_session.emit")
    def test_user_pointer_motion_during_typing_stops_before_next_character(self, emit):
        obj = self.session()
        obj.propose('{"op":"type","text":"Hi","x":200,"y":310}')
        obj.advance()
        obj.write_char(0)
        obj.io.check_pointer.side_effect = Changed()
        obj.guard(lambda: obj.write_char(1))
        obj.io.type_char.assert_called_once_with("H")
        self.assertEqual(emit.call_args.args[0], "stopped")

    @patch("computer_session.emit")
    def test_finished_does_not_type_or_click(self, emit):
        obj = self.session()
        obj.propose('{"op":"done","text":"Confirmed"}')
        obj.io.mouse.assert_not_called()
        self.assertEqual(emit.call_args.args[0], "done")
        self.assertTrue(obj.closed)

    @patch("computer_session.emit")
    def test_auto_local_only_and_generated_text_requires_review(self, emit):
        obj = self.session()
        self.assertFalse(obj.automatic)
        self.assertFalse(obj.opt_in.isChecked())
        obj.config["goal"] = "Use Orbit 42"
        self.assertTrue(obj.literal_entry("Orbit 42"))
        self.assertFalse(obj.literal_entry("New text"))
        obj.automatic = True
        obj.propose('{"op":"type","text":"New text","x":20,"y":35}')
        self.assertEqual(obj.phase, "review")
        self.assertFalse(obj.automatic)
        obj.io.point.assert_not_called()
        obj.finish()

    @patch("computer_session.emit")
    def test_stop_invalidates_auto_step_and_manual_cancels_timer(self, emit):
        for stop in (True, False):
            obj = self.session()
            obj.bar.show()
            obj.automatic = True
            obj.propose('{"op":"click","x":120,"y":150}')
            self.assertEqual(obj.phase, "counting")
            if stop:
                obj.finish()
            else:
                obj.advance()
                self.assertEqual(obj.phase, "review")
                self.assertFalse(obj.automatic)
            obj.tick(obj.command, 0)
            obj.io.point.assert_not_called()
            obj.io.mouse.assert_not_called()
            obj.finish()

    @patch("computer_session.emit")
    def test_countdown_interrupted_by_pointer_takeover(self, emit):
        obj = self.session()
        obj.bar.show()
        obj.automatic = True
        obj.propose('{"op":"scroll","delta":1,"x":120,"y":150}')
        obj.review_pointer = None
        obj.tick(obj.command, 0)
        self.assertEqual(obj.phase, "review")
        self.assertFalse(obj.automatic)
        obj.io.point.assert_not_called()
        obj.finish()

    @patch("computer_input.QCursor")
    def test_pointer_yields_to_person(self, cursor):
        from computer_input import Device
        from PySide6.QtCore import QPoint

        io = Device()
        io.check = Mock()
        io.buttons_down = Mock(return_value=True)
        with self.assertRaises(Changed):
            io.point(QPoint(50, 50))
        cursor.setPos.assert_not_called()
        io.buttons_down.return_value = False
        cursor.pos.return_value = QPoint(50, 50)
        io.point(QPoint(50, 50))
        cursor.pos.return_value = QPoint(50, 51)
        with self.assertRaises(Changed):
            io.check_pointer()

    @patch("computer_session.emit")
    def test_scroll_direction_and_dock_lock(self, emit):
        obj = self.session()
        obj.pt = True
        obj.propose('{"op":"scroll","delta":-2,"x":100,"y":120}')
        self.assertIn("Rolar para baixo × 2", obj.details.toPlainText())
        prior = obj.bar.geometry()
        obj.switch_edge()
        self.assertEqual(prior, obj.bar.geometry())
        obj.io.mouse.assert_not_called()
        obj.finish()

    def test_mac_rejects_another_window_of_the_same_process(self):
        from computer_input import Mac

        io = Mac.__new__(Mac)
        io.focus = Mock(return_value=101)
        io.lib = Mock()
        io.focused_window = Mock(side_effect=[17, 18, 19])
        io.lib.CFEqual.side_effect = [True, False]
        io.pin()
        io.check()
        with self.assertRaises(Changed):
            io.check()
        self.assertEqual([c.args[0] for c in io.lib.CFRelease.call_args_list], [18, 19])
        io.close()
        io.close()
        io.lib.CFRelease.assert_called_with(17)
        self.assertEqual(io.lib.CFRelease.call_count, 3)

    def test_mac_missing_accessibility_window_prevents_input(self):
        from computer_input import Mac

        io = Mac.__new__(Mac)
        io.focus = Mock(return_value=101)
        io.lib = Mock()
        io.lib.AXUIElementCreateApplication.return_value = 202
        io.lib.CFStringCreateWithCString.return_value = 42
        io.lib.AXUIElementSetMessagingTimeout.return_value = 0
        io.lib.AXUIElementCopyAttributeValue.return_value = -25204
        with self.assertRaises(Changed):
            io.pin()
        self.assertEqual(io.lib.CFRelease.call_count, 2)
        io.lib.CGEventPost.assert_not_called()

    @patch("computer_input.QCursor")
    def test_mac_events_check_target_and_release(self, cursor):
        from computer_input import Mac
        from PySide6.QtCore import QPoint

        io = Mac.__new__(Mac)
        io.check = Mock()
        io.hit = Mock()
        io.lib = Mock()
        io.lib.CGEventSourceButtonState.return_value = False
        cursor.pos.return_value = io.expected = QPoint(50, 50)
        io.drag(QPoint(100, 100))
        self.assertEqual(io.hit.call_count, 17)
        self.assertEqual(
            [e.args[1] for e in io.lib.CGEventCreateMouseEvent.call_args_list],
            [1] + [6] * 16 + [2],
        )
        self.assertEqual(io.lib.CFRelease.call_count, 18)
        io.key("pageup")
        self.assertEqual(
            [e.args[1:] for e in io.lib.CGEventCreateKeyboardEvent.call_args_list],
            [(116, True), (116, False)],
        )
        for kind, expected in (("right_click", [3, 4]), ("double_click", [1, 2, 1, 2])):
            io.lib.CGEventCreateMouseEvent.reset_mock()
            io.lib.CGEventSetIntegerValueField.reset_mock()
            io.mouse(0, kind)
            self.assertEqual(
                [e.args[1] for e in io.lib.CGEventCreateMouseEvent.call_args_list],
                expected,
            )
            self.assertEqual(
                [e.args[2] for e in io.lib.CGEventSetIntegerValueField.call_args_list],
                [1, 1] if kind == "right_click" else [1, 1, 2, 2],
            )
        io.hit.side_effect = Changed()
        with self.assertRaises(Changed):
            io.mouse(0)
        self.assertEqual(io.lib.CGEventPost.call_count, 26)

    @unittest.skipUnless(sys.platform == "win32", "Windows packet layout")
    def test_windows_drag_and_key_packets_without_desktop_input(self):
        from PySide6.QtCore import QPoint
        from computer_input import Windows

        with (
            patch("computer_input.c.WinDLL") as dll,
            patch("computer_input.QCursor.pos", return_value=QPoint(40, 40)),
        ):
            io = Windows()
            u = dll.return_value
            io.check = Mock()
            io.target = 123
            io.pt.x = 40
            io.pt.y = 40
            io.expected = QPoint(40, 40)
            u.GetAsyncKeyState.return_value = 0
            u.GetCursorPos.return_value = True
            u.GetAncestor.return_value = 123
            u.GetSystemMetrics.side_effect = lambda n: {76: 0, 77: 0, 78: 800, 79: 800}[
                n
            ]
            u.SendInput.side_effect = lambda count, events, size: count
            io.drag(QPoint(210, 80))
            count, events, _ = u.SendInput.call_args.args
            self.assertEqual(count, 19)
            self.assertEqual(events[0].data.mouse.flags, 2)
            self.assertEqual(events[17].data.mouse.flags, 0xC001)
            self.assertEqual(events[18].data.mouse.flags, 4)
            io.key("right")
            count, events, _ = u.SendInput.call_args.args
            self.assertEqual(count, 2)
            self.assertEqual(events[0].data.key.vk, 0x27)
            self.assertEqual(events[1].data.key.flags, 3)
            for kind, expected in (
                ("right_click", [8, 16]),
                ("double_click", [2, 4, 2, 4]),
            ):
                io.mouse(0, kind)
                count, events, _ = u.SendInput.call_args.args
                self.assertEqual([e.data.mouse.flags for e in events], expected)
            u.GetAncestor.return_value = 456
            with self.assertRaises(Changed):
                io.drag(QPoint(220, 100))
            self.assertEqual(u.SendInput.call_count, 4)
