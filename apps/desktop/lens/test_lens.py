"""Run with python -m unittest. No real pixels, hotkeys, traffic or credentials."""

import os

os.environ["QT_QPA_PLATFORM"] = "offscreen"
import json
import io
import unittest
from unittest.mock import Mock, patch
from PySide6.QtCore import QPoint, QRect, QSize, Qt, QObject, Signal
from PySide6.QtGui import QColor, QImage, QPainter
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication, QMessageBox
from PySide6.QtNetwork import QNetworkReply
import assistant_api
import native
import mac_ax
from orbit_lens import HoldGesture, HoverIntent, Panel, PointDaemon, Snapshot, anchor, capture_consent, point_anchor, point_pipe_smoke, semantic_box, smoke

app = QApplication.instance() or QApplication([])


class TestHoldGesture(unittest.TestCase):
    def test_release_after_hold_points_without_a_click(self):
        gesture = HoldGesture()
        self.assertEqual(gesture.update("held", QPoint(200, 120), 1.0), "began")
        self.assertEqual(gesture.update("held", QPoint(202, 121), 1.08), "moved")
        self.assertEqual(gesture.update("partial", QPoint(202, 121), 1.42), "released")
        self.assertEqual(gesture.points, [QPoint(200, 120), QPoint(202, 121)])
        self.assertEqual(gesture.update("held", QPoint(202, 121), 1.43), "idle")
        gesture.update("off", QPoint(202, 121), 1.44)
        self.assertEqual(gesture.update("held", QPoint(202, 121), 1.45), "began")

    def test_short_tap_and_other_chords_never_capture(self):
        gesture = HoldGesture()
        gesture.update("held", QPoint(20, 20), 2.0)
        self.assertEqual(gesture.update("off", QPoint(20, 20), 2.05), "cancelled")
        gesture.update("held", QPoint(20, 20), 3.0)
        self.assertEqual(gesture.update("invalid", QPoint(21, 20), 3.3), "cancelled")
        self.assertFalse(gesture.active)
        self.assertEqual(gesture.update("held", QPoint(30, 30), 3.4), "idle")
        gesture.update("off", QPoint(30, 30), 3.5)
        self.assertEqual(gesture.update("held", QPoint(30, 30), 3.6), "began")

    def test_escape_latches_until_every_modifier_is_up(self):
        gesture = HoldGesture()
        gesture.update("held", QPoint(5, 5), 1)
        self.assertEqual(gesture.update("escape", QPoint(5, 5), 1.2), "cancelled")
        self.assertEqual(gesture.update("partial", QPoint(5, 5), 1.3), "idle")
        self.assertEqual(gesture.update("held", QPoint(5, 5), 1.4), "idle")
        gesture.update("off", QPoint(5, 5), 1.5)
        self.assertEqual(gesture.update("held", QPoint(5, 5), 1.6), "began")

    def test_eight_point_motion_qualifies_before_still_hold_delay(self):
        gesture = HoldGesture()
        gesture.update("held", QPoint(10, 10), 1)
        gesture.update("held", QPoint(18, 10), 1.04)
        self.assertEqual(gesture.update("partial", QPoint(18, 10), 1.05), "released")

    def test_sweep_retains_a_bounded_pointer_trail(self):
        gesture = HoldGesture(0)
        gesture.update("held", QPoint(0, 0), 0)
        for x in range(80):
            gesture.update("held", QPoint(x, x // 2), x / 100)
        self.assertEqual(gesture.update("off", QPoint(80, 40), 1), "released")
        self.assertLessEqual(len(gesture.points), 32)
        self.assertEqual(gesture.points[-1], QPoint(80, 40))
        self.assertTrue(gesture.bounds.contains(QPoint(0, 0)))
        self.assertTrue(gesture.bounds.contains(QPoint(80, 40)))

    def test_early_motion_stays_latched_after_return_and_trail_eviction(self):
        gesture = HoldGesture()
        gesture.update("held", QPoint(0, 0), 0)
        gesture.update("held", QPoint(9, 0), 0.01)
        for index in range(40):
            gesture.update("held", QPoint(index % 2, 0), 0.02 + index / 1000)
        self.assertEqual(gesture.update("partial", QPoint(0, 0), 0.08), "released")

    def test_exact_still_delay_tolerates_float_rounding(self):
        gesture = HoldGesture()
        gesture.update("held", QPoint(0, 0), 1.0)
        self.assertEqual(gesture.update("off", QPoint(0, 0), 1.4 - 1e-12), "released")


class TestHoverIntent(unittest.TestCase):
    def test_dwell_requires_a_stable_pointer_and_rearms_after_escape_motion(self):
        hover = HoverIntent(dwell=0.7, motion=6, rearm=12)
        self.assertEqual(hover.update(QPoint(100, 100), 1.0), "moved")
        self.assertEqual(hover.update(QPoint(104, 102), 1.69), "idle")
        self.assertEqual(hover.update(QPoint(104, 102), 1.70), "ready")
        self.assertEqual(hover.update(QPoint(104, 102), 1.71, escape=True), "cancelled")
        self.assertEqual(hover.update(QPoint(110, 104), 2.0), "idle")
        self.assertEqual(hover.update(QPoint(120, 104), 2.1), "moved")
        self.assertEqual(hover.update(QPoint(120, 104), 2.8), "ready")

    def test_movement_restarts_dwell(self):
        hover = HoverIntent(dwell=0.7, motion=6)
        hover.update(QPoint(10, 10), 1.0)
        self.assertEqual(hover.update(QPoint(17, 10), 1.6), "moved")
        self.assertEqual(hover.update(QPoint(17, 10), 2.29), "idle")
        self.assertEqual(hover.update(QPoint(17, 10), 2.30), "ready")


class TestPointProtocol(unittest.TestCase):
    def test_automatic_hover_never_captures_until_its_badge_is_clicked_and_approved(self):
        daemon = PointDaemon(testing=True, automatic=True)
        point = QPoint(200, 100)
        daemon.hover.blocked_at = QPoint(0, 0)
        prompt = Mock()
        with (
            patch("native.point_state", return_value="off"),
            patch("orbit_lens.QCursor.pos", return_value=point),
            patch("orbit_lens.time.monotonic", side_effect=[1.0, 1.71]),
            patch("native.mouse_buttons", return_value=False),
            patch("orbit_lens.PointBadge") as badge,
            patch("orbit_lens.HoverPrompt", return_value=prompt),
            patch("native.emit_selection") as emit,
            patch.object(daemon, "capture") as capture,
        ):
            daemon.poll()
            daemon.poll()
            capture.assert_not_called()
            emit.assert_not_called()
            self.assertTrue(daemon.hover_active)
            prompt.show.assert_called_once()
            daemon.activate_hover()
            capture.assert_not_called()
            emit.assert_called_once_with(b'{"event":"release"}\n')
            self.assertTrue(daemon.awaiting)
            badge.return_value.close.assert_called_once()

    def test_agent_color_command_updates_live_and_retained_pointer_marks(self):
        daemon = PointDaemon(testing=True)
        daemon.badge = Mock()
        daemon.retained = Mock()
        daemon.answer('{"event":"color","color":"#e65100"}')
        self.assertEqual(daemon.color, "#e65100")
        self.assertEqual(daemon.badge.color.name(), "#e65100")
        self.assertEqual(daemon.retained.color.name(), "#e65100")
        daemon.badge.update.assert_called_once()
        daemon.retained.update.assert_called_once()

    def test_automatic_mode_preserves_the_manual_hold_gesture(self):
        daemon = PointDaemon(testing=True, automatic=True)
        daemon.auto_paused = True
        point = QPoint(80, 60)
        with (
            patch("native.point_state", side_effect=["held", "off"]),
            patch("orbit_lens.QCursor.pos", return_value=point),
            patch("orbit_lens.time.monotonic", side_effect=[1.0, 1.45]),
            patch("orbit_lens.PointBadge"),
            patch("native.emit_selection") as emit,
        ):
            daemon.poll()
            daemon.poll()
        emit.assert_called_once_with(b'{"event":"release"}\n')
        self.assertTrue(daemon.awaiting)

    def test_escape_dismisses_hover_prompt_and_requires_pointer_motion_to_rearm(self):
        daemon = PointDaemon(testing=True, automatic=True)
        point = QPoint(80, 60)
        daemon.hover_active = True
        daemon.hover_prompt = Mock()
        daemon.badge = Mock()
        with (
            patch("native.point_state", return_value="escape"),
            patch("orbit_lens.QCursor.pos", return_value=point),
            patch("orbit_lens.time.monotonic", return_value=1.0),
        ):
            daemon.poll()
        self.assertFalse(daemon.hover_active)
        self.assertIsNone(daemon.hover_prompt)
        self.assertEqual(daemon.hover.blocked_at, point)

    def test_hover_prompt_stays_available_only_on_the_path_to_its_clickable_surface(self):
        daemon = PointDaemon(testing=True, automatic=True)
        daemon.hover_active = True
        daemon.hover_origin = QPoint(100, 100)
        daemon.hover_prompt = Mock()
        daemon.hover_prompt.frameGeometry.return_value = QRect(116, 116, 130, 36)
        daemon.badge = Mock()
        with (
            patch("native.point_state", return_value="off"),
            patch("native.mouse_buttons", return_value=False),
            patch("orbit_lens.QApplication.mouseButtons", return_value=Qt.NoButton),
            patch("orbit_lens.QCursor.pos", side_effect=[QPoint(118, 118), QPoint(400, 300)]),
            patch("orbit_lens.time.monotonic", side_effect=[1.0, 1.1]),
        ):
            daemon.poll()
            self.assertTrue(daemon.hover_active)
            daemon.poll()
        self.assertFalse(daemon.hover_active)
        self.assertIsNone(daemon.hover_prompt)
        self.assertEqual(daemon.hover.blocked_at, QPoint(400, 300))

    def test_automatic_hover_never_opens_while_the_pointer_is_dragging(self):
        daemon = PointDaemon(testing=True, automatic=True)
        point = QPoint(100, 100)
        with (
            patch("native.point_state", return_value="off"),
            patch("native.mouse_buttons", return_value=True),
            patch("orbit_lens.QApplication.mouseButtons", return_value=Qt.LeftButton),
            patch("orbit_lens.QCursor.pos", return_value=point),
            patch("orbit_lens.time.monotonic", side_effect=[1.0, 2.0]),
            patch("orbit_lens.HoverPrompt") as prompt,
        ):
            daemon.poll()
            daemon.poll()
        prompt.assert_not_called()
        self.assertEqual(daemon.hover.blocked_at, point)

    def test_prompt_press_survives_poll_until_the_real_button_release(self):
        daemon = PointDaemon(testing=True, automatic=True)
        point = QPoint(120, 100)
        with (
            patch("orbit_lens.PointBadge"),
            patch("native.emit_selection") as emit,
        ):
            daemon.begin_hover(point)
            app.processEvents()
            action = daemon.hover_prompt.action
            cursor = action.mapToGlobal(action.rect().center())
            with (
                patch("native.point_state", return_value="off"),
                patch("native.mouse_buttons", return_value=True),
                patch("orbit_lens.QApplication.mouseButtons", return_value=Qt.LeftButton),
                patch("orbit_lens.QCursor.pos", return_value=cursor),
                patch("orbit_lens.time.monotonic", return_value=2.0),
            ):
                QTest.mousePress(action, Qt.LeftButton)
                QTest.qWait(10)
                daemon.poll()
                self.assertTrue(daemon.hover_active)
                self.assertTrue(action.isDown())
                QTest.mouseRelease(action, Qt.LeftButton)
        self.assertTrue(daemon.awaiting)
        emit.assert_called_once_with(b'{"event":"release"}\n')

    def test_automatic_mode_waits_for_initial_pointer_motion_and_pause_is_scoped(self):
        point = QPoint(300, 200)
        with patch("orbit_lens.QCursor.pos", return_value=point):
            daemon = PointDaemon(testing=True, automatic=True)
        with (
            patch("native.point_state", return_value="off"),
            patch("native.mouse_buttons", return_value=False),
            patch("orbit_lens.QApplication.mouseButtons", return_value=Qt.NoButton),
            patch("orbit_lens.QCursor.pos", return_value=point),
            patch("orbit_lens.time.monotonic", side_effect=[1.0, 2.0]),
            patch("orbit_lens.HoverPrompt") as prompt,
        ):
            daemon.poll()
            daemon.poll()
        prompt.assert_not_called()
        daemon.answer("pause")
        self.assertTrue(daemon.auto_paused)
        with patch("orbit_lens.QCursor.pos", return_value=QPoint(400, 200)):
            daemon.answer("resume")
        self.assertFalse(daemon.auto_paused)
        self.assertEqual(daemon.hover.blocked_at, QPoint(400, 200))

    def test_invalid_agent_color_is_ignored(self):
        daemon = PointDaemon(testing=True)
        daemon.answer('{"event":"color","color":"red"}')
        self.assertEqual(daemon.color, "#4668ea")

    def test_bounded_release_lookup_takes_the_worker_lock_only_once(self):
        box = (40, 60, 280, 90)
        with patch("native.sys.platform", "win32"), patch("native._uia_info", return_value={"bounds": box}):
            self.assertEqual(native.element_bounds(75, 88, timeout=0.25), box)
            self.assertEqual(native.element_bounds(75, 88, timeout=0.25), box)


    def test_local_target_preview_refuses_passwords_and_edit_controls(self):
        self.assertIsNone(native.safe_preview(50004, False, "private draft"))
        self.assertIsNone(native.safe_preview(50030, False, "private document"))
        self.assertIsNone(native.safe_preview(50000, True, "secret"))
        self.assertEqual(native.safe_preview(50000, False, "  Save\nchanges  "), "Save changes")
        self.assertLessEqual(len(native.safe_preview(50000, False, "x" * 200)), 64)

    def test_dismiss_clears_retained_highlight_even_when_not_awaiting_capture(self):
        daemon = PointDaemon(testing=True)
        retained = daemon.retained = Mock()
        daemon.target = {"box": QRect(10, 10, 40, 20)}
        daemon.answer("dismiss")
        retained.close.assert_called_once()
        self.assertIsNone(daemon.retained)
        self.assertIsNone(daemon.target)

    def test_card_anchor_uses_small_item_trail_or_spot(self):
        end = QPoint(100, 50)
        small = QRect(0, 0, 600, 140)
        trail = QRect(90, 40, 20, 20)
        self.assertEqual(point_anchor(small, trail, end), small)
        self.assertEqual(point_anchor(QRect(0, 0, 601, 141), trail, end), trail)
        self.assertEqual(point_anchor(QRect(0, 0, 10, 10), None, end), QRect(96, 46, 8, 34))

    @patch("orbit_lens.offer_mac_accessibility", return_value=False)
    def test_approved_hold_reads_one_synthetic_frame_and_returns_only_the_target(self, _offer):
        screen = Mock()
        screen.geometry.return_value = QRect(0, 0, 800, 600)
        screen.devicePixelRatio.return_value = 1.25
        screen.grabWindow.return_value.toImage.return_value = grid(1.25)
        daemon = PointDaemon(testing=True)
        with (
            patch("orbit_lens.QApplication") as qt,
            patch("orbit_lens.QCursor") as cursor,
            patch("orbit_lens.PointBadge"),
            patch("orbit_lens.capture_consent", return_value=True),
            patch("native.permission", return_value=True),
            patch("native.element_bounds", return_value=None),
            patch("native.point_state", side_effect=["held", "off"]),
            patch("native.source_app", return_value="Calendar") as source,
            patch("native.emit_selection") as emit,
            patch("orbit_lens.time.monotonic", side_effect=[1.0, 1.45]),
        ):
            qt.screenAt.return_value = screen
            cursor.pos.return_value = QPoint(200, 100)
            daemon.poll()
            daemon.poll()
            emit.assert_called_once_with(b'{"event":"release"}\n')
            screen.grabWindow.assert_not_called()
            with patch("orbit_lens.QTimer.singleShot", side_effect=lambda _, read: read()):
                daemon.answer("capture")
            screen.grabWindow.assert_called_once_with(0)
            source.assert_called_once_with(250, 125)
            area = json.loads(emit.call_args.args[0])
            self.assertEqual(area["event"], "selection")
            self.assertEqual(area["source"], "Calendar")
            self.assertLess(area["width"], 300)
            self.assertLess(area["height"], 100)
            self.assertTrue(area["png"].startswith("iVBORw0KGgo"))
            self.assertFalse(daemon.awaiting)

    def test_command_lines_frame_split_pipe_chunks(self):
        self.assertEqual(
            list(native._command_lines([b"cap", b"ture\ncan", b"cel\nquit"])),
            ["capture", "cancel", "quit"],
        )

    def test_point_capture_requires_shared_consent(self):
        daemon = PointDaemon(testing=True)
        daemon.awaiting = True
        with (
            patch("orbit_lens.capture_consent", return_value=False),
            patch.object(daemon, "capture") as capture,
            patch("native.emit_selection") as emit,
        ):
            daemon.answer("capture")
        capture.assert_not_called()
        emit.assert_called_once_with(b'{"event":"error","error":"consent"}\n')
        self.assertFalse(daemon.awaiting)

    def test_consent_acceptance_is_persisted_for_both_capture_paths(self):
        settings = Mock()
        settings.value.return_value = None
        with (
            patch("orbit_lens.QSettings", return_value=settings),
            patch("orbit_lens.QMessageBox.question", return_value=QMessageBox.Yes),
        ):
            self.assertTrue(capture_consent())
        settings.setValue.assert_called_once_with("consent", "yes")

    def test_synthetic_pipe_handshake_never_reads_real_inputs(self):
        with (
            patch("native.command_lines", return_value=iter(["capture"])),
            patch("native.emit_selection") as emit,
            patch("native.point_state") as point,
            patch("native.permission") as permission,
        ):
            self.assertEqual(point_pipe_smoke(), 0)
        point.assert_not_called()
        permission.assert_not_called()
        self.assertIn(b'"event":"selection"', emit.call_args.args[0])

    @patch("orbit_lens.MAC", False)
    def test_semantic_bounds_are_scaled_into_screen_local_points(self):
        screen = Mock()
        screen.geometry.return_value = QRect(100, 50, 800, 600)
        screen.devicePixelRatio.return_value = 1.5
        snapshot = Mock(bounds=QRect(0, 0, 800, 600))
        with patch("native.element_bounds", return_value=(175, 125, 300, 90)) as bounds:
            box = semantic_box(screen, QPoint(200, 120), snapshot)
        bounds.assert_called_once_with(250, 155, timeout=0.12)
        self.assertEqual(box, QRect(50, 50, 200, 60))

    def test_semantic_bounds_reject_stale_tiny_or_offscreen_elements(self):
        screen = Mock()
        screen.geometry.return_value = QRect(0, 0, 800, 600)
        screen.devicePixelRatio.return_value = 1.0
        snapshot = Mock(bounds=QRect(0, 0, 800, 600))
        for result in (None, (5000, 5000, 20, 20), (10, 10, 2, 2)):
            with patch("native.element_bounds", return_value=result):
                self.assertIsNone(semantic_box(screen, QPoint(100, 100), snapshot))


class TestMacPoint(unittest.TestCase):
    def test_retina_accessibility_uses_global_points_not_pixels(self):
        screen = Mock()
        screen.geometry.return_value = QRect(-1440, -90, 1440, 900)
        screen.devicePixelRatio.return_value = 2.0
        snapshot = Mock(bounds=QRect(0, 0, 1440, 900))
        with (
            patch("orbit_lens.MAC", True),
            patch("native.sys.platform", "darwin"),
            patch("mac_ax.lookup", return_value={"bounds": (-1400.5, -20.5, 100, 31)}) as hit,
        ):
            box = semantic_box(screen, QPoint(-1375, 0), snapshot)
        hit.assert_called_once_with(-1375, 0)
        self.assertEqual(box, QRect(39, 69, 101, 32))

    def test_mac_labels_exclude_editable_secure_and_document_content(self):
        api = Mock()
        api.pair.side_effect = lambda _, key, kind: (10, 10) if kind == 1 else (90, 40)
        for role, subrole in [("AXTextField", ""), ("AXTextArea", ""), ("AXButton", "AXSecureTextField"), ("AXDocument", "")]:
            fields = {b"AXRole": role, b"AXSubrole": subrole}
            api.text.side_effect = lambda _, key: fields[key]
            info = mac_ax.describe(api, 1, 15, 15)
            self.assertFalse(info and info["name"])
        fields = {b"AXRole": "AXButton", b"AXSubrole": "", b"AXTitle": "Launch review"}
        self.assertEqual(mac_ax.describe(api, 1, 15, 15)["name"], "Launch review")
        self.assertIsNone(mac_ax.describe(api, 1, 200, 400))

    def test_mac_hit_keeps_one_object_for_bounds_label_and_source_and_releases_all_handles(self):
        api = Mock()
        api.trusted.return_value = True
        api.system.return_value = 10
        api.application.return_value = 12
        def put(pointer, number):
            pointer._obj.value = number
            return 0
        api.hit.side_effect = lambda root, x, y, out: put(out, 11)
        api.pid.side_effect = lambda item, out: put(out, 99999999)
        api.pair.side_effect = lambda _, key, kind: (10, 10) if kind == 1 else (90, 40)
        fields = {b"AXRole": "AXButton", b"AXSubrole": "", b"AXTitle": "Launch review"}
        api.text.side_effect = lambda item, key: "Calendar" if item == 12 else fields[key]
        frames = []
        result = mac_ax.Accessibility.lookup(api, 15, 15, frames.append)
        self.assertEqual(frames, [{"bounds": (10, 10, 90, 40), "name": None}])
        self.assertEqual(result, {"bounds": (10, 10, 90, 40), "name": "Launch review", "source": "Calendar"})
        self.assertEqual([call.args[0] for call in api.release.call_args_list], [12, 11, 10])
        api.hit.assert_called_once()

    def test_denied_accessibility_does_not_start_hit_testing(self):
        api = Mock()
        api.trusted.return_value = False
        self.assertIsNone(mac_ax.Accessibility.lookup(api, 1, 2))
        api.system.assert_not_called()

    def test_accessibility_setup_cancels_pending_capture(self):
        daemon = PointDaemon(testing=True)
        daemon.awaiting = True
        with (
            patch("orbit_lens.capture_consent", return_value=True),
            patch("orbit_lens.offer_mac_accessibility", return_value=True),
            patch("native.emit_selection") as emit,
            patch("orbit_lens.QTimer.singleShot") as timer,
        ):
            daemon.answer("capture")
        timer.assert_not_called()
        self.assertFalse(daemon.awaiting)
        self.assertEqual(json.loads(emit.call_args.args[0])["error"], "permission")

    def test_retina_highlight_and_release_keep_final_target_and_local_label(self):
        screen = Mock()
        screen.geometry.return_value = QRect(-800, 0, 800, 600)
        screen.devicePixelRatio.return_value = 2.0
        screen.grabWindow.return_value.toImage.return_value = grid(2)
        daemon = PointDaemon(testing=True)
        point = QPoint(-650, 100)
        daemon.gesture.update("held", QPoint(-730, 60), 1.0)
        daemon.gesture.update("held", point, 1.2)
        token = daemon.target_token = object()
        sample = dict(point=point, screen=screen.geometry(), origin=screen.geometry().topLeft(), ratio=1.0, token=token)
        info = dict(bounds=(-700, 80, 190, 50), source="Calendar", name="Launch review")
        with (
            patch("orbit_lens.MAC", True),
            patch("native.sys.platform", "darwin"),
            patch("orbit_lens.QCursor.pos", return_value=point),
            patch("orbit_lens.QApplication") as qt,
            patch("native.point_state", return_value="off"),
            patch("native.permission", return_value=True),
            patch("native.emit_selection") as emit,
            patch("orbit_lens.PointBadge"),
        ):
            qt.screenAt.return_value = screen
            daemon.apply_target((sample, info))
            daemon.poll()
            daemon.capture()
            area = json.loads(emit.call_args.args[0])
        self.assertEqual((area["x"], area["y"], area["width"], area["height"]), (-1400, 160, 380, 100))
        self.assertEqual((area["source"], area["targetName"]), ("Calendar", "Launch review"))
        daemon.answer("dismiss")
        self.assertIsNone(daemon.retained)


def grid(scale=1):
    image = QImage(round(800 * scale), round(600 * scale), QImage.Format_RGB32)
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
