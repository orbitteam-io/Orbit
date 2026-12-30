"""Orbit Lens — a user-invoked point picker and floating conversation."""

import html
import json
import math
import os
from pathlib import Path
import sys
import threading
import time

from PySide6.QtCore import QPoint, QRect, QSize, Qt, QTimer, QUrl, QLocale, QSettings, QObject, Signal
from PySide6.QtGui import QColor, QCursor, QIcon, QImage, QPainter, QPen, QPixmap
from PySide6.QtWidgets import (
    QApplication,
    QComboBox,
    QFrame,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMenu,
    QMessageBox,
    QPushButton,
    QSystemTrayIcon,
    QTextBrowser,
    QVBoxLayout,
    QWidget,
)
import native
from target import Snapshot, anchor, between
import assistant_api

ASSET = Path(__file__).resolve().parent / (
    "orbit.png" if getattr(sys, "frozen", False) else "../src/lens/orbit.png"
)
PT = QLocale.system().name().startswith("pt")
MAC = sys.platform == "darwin"


def t(en, pt):
    return pt if PT else en


def button(title, fn, primary=False):
    b = QPushButton(title)
    b.setCursor(Qt.PointingHandCursor)
    b.clicked.connect(lambda: fn())
    if primary:
        b.setObjectName("primary")
    return b


def label(s):
    widget = QLabel(s)
    widget.setTextFormat(Qt.PlainText)
    widget.setWordWrap(True)
    return widget


def line(*widgets):
    row = QHBoxLayout()
    row.setSpacing(6)
    for w in widgets:
        if w is None:
            row.addStretch()
        else:
            row.addWidget(w)
    return row


def drag_rect(start, end):
    return QRect(
        QPoint(min(start.x(), end.x()), min(start.y(), end.y())),
        QPoint(max(start.x(), end.x()), max(start.y(), end.y())),
    )


def capture_consent():
    """One shared, persisted gate for every native still-screen capture path."""
    if QSettings().value("consent") == "yes":
        return True
    prompt = t(
        "Allow Orbit Lens to take one still image of the current screen each time you invoke selection? Only the chosen area returns to Orbit. Nothing is sent to a model until Send.",
        "Permitir que o Orbit Lens capture uma imagem da tela a cada seleção que você iniciar? Só a área escolhida volta ao Orbit. O envio ao modelo exige sua ação.",
    )
    if (
        QMessageBox.question(
            None,
            "Orbit Lens",
            prompt,
            QMessageBox.Yes | QMessageBox.No,
            QMessageBox.No,
        )
        != QMessageBox.Yes
    ):
        return False
    QSettings().setValue("consent", "yes")
    return True


def offer_mac_accessibility():
    # Offer the optional permission once, only after explicit local capture consent.
    if not MAC or QSettings().value("ax-offered") == "yes":
        return False
    import mac_ax
    if mac_ax.trusted():
        return False
    QSettings().setValue("ax-offered", "yes")
    choice = QMessageBox.question(
        None, "Orbit Lens",
        t("Enable Accessibility to highlight items while pointing? Open System Settings, allow Orbit Lens under Accessibility, then point again. Choose No to keep using visual selection.",
          "Ativar Acessibilidade para destacar itens ao apontar? Abra os Ajustes do Sistema, permita o Orbit Lens em Acessibilidade e aponte novamente. Se escolher Não, a seleção visual continua disponível."),
        QMessageBox.Yes | QMessageBox.No, QMessageBox.No,
    )
    if choice != QMessageBox.Yes:
        return False
    from PySide6.QtGui import QDesktopServices
    QDesktopServices.openUrl(QUrl("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"))
    return True


def accessibility_scale(screen):
    # Apple AX and Qt both use top-left desktop points, including on Retina.
    return 1.0 if MAC else float(screen.devicePixelRatio())


def point_anchor(item, trail, end):
    """Anchor a small item, a sweep, or the pointer, in screen-local points."""
    # Adapted from OpenMausBot electron/point-panels.mjs captureAnchor (Apache-2.0).
    if item and item.height() <= 140 and item.width() <= 600 and item.adjusted(-1, -1, 1, 1).contains(end):
        return item
    if trail:
        return trail
    return QRect(end.x() - 4, end.y() - 4, 8, 34)


def semantic_box(screen, point, snapshot):
    """Map a bounded UIA or AX element rectangle into screenshot-local points."""
    geometry = screen.geometry()
    ratio = accessibility_scale(screen)
    local = point - geometry.topLeft()
    # Qt uses a desktop origin plus scaled monitor-local coordinates on Windows.
    physical = local * ratio + geometry.topLeft()
    bounds = native.element_bounds(physical.x(), physical.y(), timeout=0.12)
    if not bounds:
        return None
    left, top, width, height = bounds
    x = (left - geometry.x()) / ratio
    y = (top - geometry.y()) / ratio
    right = x + width / ratio
    bottom = y + height / ratio
    box = QRect(
        math.floor(x),
        math.floor(y),
        math.ceil(right) - math.floor(x),
        math.ceil(bottom) - math.floor(y),
    ).intersected(snapshot.bounds)
    if min(box.width(), box.height()) < 6 or not box.contains(local):
        return None
    # A desktop/root element is not a useful semantic target; retain visual detection.
    if box.width() * box.height() >= snapshot.bounds.width() * snapshot.bounds.height() * 0.9:
        return None
    return box


# Port of OpenMausBot PointerCore/HoldMachine.swift to Qt polling (Apache-2.0).
class HoldGesture:
    """Deterministic state for a modifier-only hold; it never observes character keys."""

    def __init__(self, minimum=0.4, motion=8):
        self.minimum = minimum
        self.motion = motion
        self.active = False
        self.blocked = False
        self.started = 0.0
        self.points = []
        self.origin = QPoint()
        self.bounds = QRect()
        self.motion_latched = False

    def add(self, point):
        point = QPoint(point)
        if not self.points or self.points[-1] != point:
            self.points = (self.points + [point])[-32:]
            self.bounds = self.bounds.united(QRect(point, QSize(1, 1)))
        distance = (point.x() - self.origin.x()) ** 2 + (point.y() - self.origin.y()) ** 2
        self.motion_latched = self.motion_latched or distance >= self.motion**2

    def update(self, state, point, now):
        if self.blocked:
            if state == "off":
                self.blocked = False
            return "idle"
        if not self.active:
            if state != "held":
                return "idle"
            self.active, self.started, self.points = True, now, [QPoint(point)]
            self.origin = QPoint(point)
            self.bounds = QRect(point, QSize(1, 1))
            self.motion_latched = False
            return "began"
        if state in ("invalid", "escape", "unsupported"):
            self.active = False
            self.blocked = True
            return "cancelled"
        if state == "held":
            self.add(point)
            return "moved"
        self.active = False
        self.add(point)
        self.blocked = state != "off"
        elapsed = now - self.started
        return "released" if self.motion_latched or elapsed + 1e-9 >= self.minimum else "cancelled"


class HoverIntent:
    """Detect a deliberate pause without observing clicks or capturing pixels."""

    def __init__(self, dwell=0.7, motion=6, rearm=12):
        self.dwell = dwell
        self.motion = motion
        self.rearm = rearm
        self.anchor = None
        self.started = 0.0
        self.blocked_at = None
        self.ready = False

    @staticmethod
    def distance(a, b):
        return (a.x() - b.x()) ** 2 + (a.y() - b.y()) ** 2

    def block(self, point):
        self.anchor = None
        self.ready = False
        self.blocked_at = QPoint(point)

    def update(self, point, now, escape=False):
        point = QPoint(point)
        if escape:
            self.block(point)
            return "cancelled"
        if self.blocked_at is not None:
            if self.distance(point, self.blocked_at) < self.rearm**2:
                return "idle"
            self.blocked_at = None
            self.anchor, self.started = point, now
            return "moved"
        if self.anchor is None or self.distance(point, self.anchor) >= self.motion**2:
            was_ready = self.ready
            self.anchor, self.started, self.ready = point, now, False
            return "cancelled" if was_ready else "moved"
        if not self.ready and now - self.started + 1e-9 >= self.dwell:
            self.ready = True
            return "ready"
        return "idle"


class PointBadge(QWidget):
    """Click-through visual feedback for the explicit point hold."""

    def __init__(self, retained=False, color="#4668ea"):
        flags = (
            Qt.FramelessWindowHint
            | Qt.WindowStaysOnTopHint
            | Qt.Tool
            | Qt.WindowTransparentForInput
            | Qt.WindowDoesNotAcceptFocus
        )
        super().__init__(None, flags)
        self.setAttribute(Qt.WA_TranslucentBackground)
        self.setAttribute(Qt.WA_ShowWithoutActivating)
        geometry = QRect()
        for screen in QApplication.screens():
            geometry = geometry.united(screen.geometry())
        self.setGeometry(geometry)
        self.points = []
        self.retained = retained
        self.color = QColor(color)
        self.target = None
        self.source = self.name = None

    def trace(self, points, target=None, source=None, name=None):
        self.points = [self.mapFromGlobal(point) for point in points]
        self.target = (
            QRect(self.mapFromGlobal(target.topLeft()), target.size()) if target else None
        )
        self.source, self.name = source, name
        self.update()

    def paintEvent(self, _):
        if not self.points:
            return
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing)
        if self.target:
            fill = QColor(self.color)
            fill.setAlpha(38)
            painter.setBrush(fill)
            painter.setPen(QPen(self.color, 2))
            painter.drawRoundedRect(self.target.adjusted(1, 1, -1, -1), 5, 5)
            text = "" if self.retained else " · ".join(part for part in (self.source, self.name) if part)
            if text:
                width = min(360, painter.fontMetrics().horizontalAdvance(text) + 24)
                chip = QRect(self.target.left(), self.target.top() - 34, width, 29)
                if chip.top() < 4:
                    chip.moveTop(self.target.bottom() + 5)
                chip.moveLeft(between(chip.left(), 4, self.width() - chip.width() - 4))
                painter.setBrush(QColor("#191c32"))
                painter.setPen(Qt.NoPen)
                painter.drawRoundedRect(chip, 14, 14)
                painter.setPen(Qt.white)
                painter.drawText(chip.adjusted(10, 0, -10, 0), Qt.AlignVCenter | Qt.AlignLeft, text)
        for index in range(1, 0 if self.retained else len(self.points)):
            alpha = max(20, int(115 * index / len(self.points)))
            trail = QColor(self.color)
            trail.setAlpha(alpha)
            painter.setPen(QPen(trail, 3, Qt.SolidLine, Qt.RoundCap))
            painter.drawLine(self.points[index - 1], self.points[index])
        if self.retained:
            return
        point = self.points[-1]
        painter.setPen(Qt.NoPen)
        painter.setBrush(self.color)
        badge = QRect(point.x() + 13, point.y() + 13, 108, 30)
        badge.moveLeft(between(badge.left(), 4, self.width() - badge.width() - 4))
        badge.moveTop(between(badge.top(), 4, self.height() - badge.height() - 4))
        painter.drawRoundedRect(badge, 15, 15)
        painter.setPen(Qt.white)
        painter.drawText(badge, Qt.AlignCenter, "◉  Orbit")


class HoverPrompt(QWidget):
    """Small intentional-action surface displayed after an automatic dwell."""

    def __init__(self, point, activate, color="#4668ea"):
        super().__init__(None, Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint | Qt.Tool)
        self.setAttribute(Qt.WA_ShowWithoutActivating)
        self.setObjectName("hoverPrompt")
        self.action = QPushButton(t("Ask Orbit", "Perguntar ao Orbit"), self)
        self.action.setCursor(Qt.PointingHandCursor)
        self.action.clicked.connect(activate)
        layout = QHBoxLayout(self)
        layout.setContentsMargins(4, 4, 4, 4)
        layout.addWidget(self.action)
        self.setStyleSheet(
            "QWidget#hoverPrompt{background:#ffffff;border:1px solid #dce0ef;border-radius:18px;}"
            f"QPushButton{{color:#ffffff;background:{QColor(color).name()};border:0;border-radius:14px;padding:7px 12px;font-weight:600;}}"
        )
        self.adjustSize()
        screen = QApplication.screenAt(point) or QApplication.primaryScreen()
        geometry = screen.availableGeometry()
        x = between(point.x() + 16, geometry.left() + 4, geometry.right() - self.width() - 4)
        y = between(point.y() + 16, geometry.top() + 4, geometry.bottom() - self.height() - 4)
        self.move(x, y)

    def contains_global(self, point):
        return self.frameGeometry().contains(point)


class PointDaemon(QObject):
    """Persistent modifier watcher. A screenshot is taken only after host approval."""

    command = Signal(str)
    targeted = Signal(object)

    def __init__(self, testing=False, automatic=False):
        super().__init__()
        self.gesture = HoldGesture()
        self.hover = HoverIntent() if automatic else None
        if self.hover:
            self.hover.block(QCursor.pos())
        self.hover_prompt = None
        self.hover_active = False
        self.hover_origin = None
        self.auto_paused = False
        self.color = "#4668ea"
        self.badge = None
        self.retained = None
        self.target = self.final_target = None
        self.targeting = False
        self.target_token = None
        self.testing = testing
        self.awaiting = False
        self.timer = QTimer(self)
        self.timer.timeout.connect(self.poll)
        self.command.connect(self.answer)
        self.targeted.connect(self.apply_target)
        if not testing:
            threading.Thread(target=self.read_commands, daemon=True).start()
            self.timer.start(16)

    def read_commands(self):
        try:
            for line in native.command_lines():
                self.command.emit(line.strip())
        finally:
            self.command.emit("quit")

    def poll(self):
        if self.awaiting:
            return
        point = QCursor.pos()
        state = native.point_state()
        now = time.monotonic()
        if self.hover and self.hover_prompt:
            if state != "off":
                self.cancel_hover(point)
                return
            buttons = native.mouse_buttons() or QApplication.mouseButtons() != Qt.NoButton
            if buttons:
                if self.hover_prompt.contains_global(point):
                    return
                self.cancel_hover(point)
                return
            if not self.hover_pointer_allowed(point):
                self.cancel_hover(point)
                return
            return
        outcome = self.gesture.update(state, point, now)
        if outcome == "began":
            self.cancel_hover(point)
            self.clear_retained()
            self.target = None
            self.badge = PointBadge(color=self.color)
            self.badge.trace(self.gesture.points)
            self.badge.show()
            self.request_target(point)
        elif outcome == "moved" and self.badge:
            if self.target and not self.target["box"].contains(point):
                self.target = None
            self.paint_badge()
            if not self.target:
                self.request_target(point)
        elif outcome == "released":
            self.final_target = self.target if self.target and self.target["box"].contains(point) else None
            self.hide_badge()
            self.awaiting = True
            native.emit_selection(b'{"event":"release"}\n')
        elif outcome == "cancelled":
            self.hide_badge()
            self.target = self.final_target = None
        elif self.hover and not self.auto_paused and state == "off":
            if native.mouse_buttons() or QApplication.mouseButtons() != Qt.NoButton:
                self.hover.block(point)
                return
            hover = self.hover.update(point, now)
            if hover == "ready":
                self.begin_hover(point)

    def begin_hover(self, point):
        self.clear_retained()
        self.target = self.final_target = None
        self.gesture.points = [QPoint(point)]
        self.gesture.origin = QPoint(point)
        self.gesture.bounds = QRect(point, QSize(1, 1))
        self.gesture.motion_latched = False
        self.hover_active = True
        self.hover_origin = QPoint(point)
        self.badge = PointBadge(color=self.color)
        self.badge.trace(self.gesture.points)
        self.badge.show()
        self.request_target(point)
        self.hover_prompt = HoverPrompt(point, self.activate_hover, self.color)
        self.hover_prompt.show()
        self.hover_prompt.raise_()

    def hover_pointer_allowed(self, point):
        if not self.hover_prompt or self.hover_origin is None:
            return False
        prompt = self.hover_prompt.frameGeometry()
        corridor = QRect(self.hover_origin, prompt.center()).normalized().adjusted(-12, -12, 12, 12)
        return corridor.united(prompt.adjusted(-6, -6, 6, 6)).contains(point)

    def activate_hover(self):
        if not self.hover_active or self.awaiting:
            return
        point = self.gesture.points[-1]
        self.final_target = self.target if self.target and self.target["box"].contains(point) else None
        self.hide_hover_prompt()
        self.hide_badge()
        self.hover_active = False
        self.awaiting = True
        if self.hover:
            self.hover.block(point)
        native.emit_selection(b'{"event":"release"}\n')

    def hide_hover_prompt(self):
        if self.hover_prompt:
            self.hover_prompt.close()
            self.hover_prompt.deleteLater()
            self.hover_prompt = None

    def cancel_hover(self, point=None):
        if self.hover and point is not None:
            self.hover.block(point)
        self.hover_active = False
        self.hover_origin = None
        self.hide_hover_prompt()
        if self.badge and not self.gesture.active:
            self.hide_badge()
        self.target = self.final_target = None

    def paint_badge(self):
        if self.badge:
            target = self.target or {}
            self.badge.trace(
                self.gesture.points,
                target.get("box"),
                target.get("source"),
                target.get("name"),
            )

    def request_target(self, point):
        if sys.platform not in ("darwin", "win32") or self.testing or self.targeting or not self.target_active():
            return
        screen = QApplication.screenAt(point)
        if not screen:
            return
        geometry = screen.geometry()
        ratio = accessibility_scale(screen)
        physical = (point - geometry.topLeft()) * ratio + geometry.topLeft()
        sample = {
            "point": QPoint(point),
            "origin": geometry.topLeft(),
            "screen": QRect(geometry),
            "ratio": ratio,
        }
        # Keep this process's transparent overlay out of accessibility hit testing.
        if self.badge:
            self.badge.hide()
        self.targeting = True
        token = self.target_token = self.preview_token = object()
        sample["token"] = token
        QTimer.singleShot(250, lambda: self.target_timeout(token))

        def read():
            published = False

            def publish_bounds(info):
                nonlocal published
                self.targeted.emit((sample, info))
                published = True

            try:
                info = native._element_info_now(physical.x(), physical.y(), publish_bounds)
            except Exception:
                info = None
            try:
                if not published:
                    publish_bounds(info)
                elif info and (info.get("name") or info.get("source")):
                    self.targeted.emit((dict(sample, preview=True), info))
            except RuntimeError:
                return  # The application closed while the accessibility provider was busy.

        threading.Thread(target=read, daemon=True).start()

    def target_timeout(self, token):
        if self.target_token is token:
            # Restore the pointer while AX or UIA is slow. Keep one lookup in flight until
            # it returns or release invalidates it. apply_target rechecks position.
            self.paint_badge()
            if self.badge and self.target_active():
                self.badge.show()

    def apply_target(self, result):
        sample, info = result
        token = sample.get("token")
        if sample.get("preview"):
            if self.preview_token is not token or not self.target or not self.target_active():
                return
            self.target["name"] = info.get("name")
            if info.get("source"):
                self.target["source"] = info["source"]
            self.paint_badge()
            return
        if self.target_token is not token:
            return
        if token is not None:
            self.target_token = None
            self.targeting = False
        if not self.target_active():
            return
        current = QCursor.pos()
        if (current - sample["point"]).manhattanLength() > 6:
            self.request_target(current)
            return
        target = None
        if info:
            left, top, width, height = info["bounds"]
            origin, ratio = sample["origin"], sample["ratio"]
            box = QRect(
                math.floor((left - origin.x()) / ratio + origin.x()),
                math.floor((top - origin.y()) / ratio + origin.y()),
                math.ceil((left + width - origin.x()) / ratio) - math.floor((left - origin.x()) / ratio),
                math.ceil((top + height - origin.y()) / ratio) - math.floor((top - origin.y()) / ratio),
            ).intersected(sample["screen"])
            if (
                min(box.width(), box.height()) >= 6
                and box.contains(current)
                and box.width() * box.height() < sample["screen"].width() * sample["screen"].height() * 0.9
            ):
                target = {"box": box, "source": info.get("source"), "name": info.get("name")}
        self.target = target
        self.paint_badge()
        if self.badge:
            self.badge.show()

    def target_active(self):
        return self.gesture.active or self.hover_active

    def hide_badge(self):
        self.preview_token = self.target_token = None
        self.targeting = False
        if self.badge:
            self.badge.close()
            self.badge.deleteLater()
            self.badge = None

    def clear_retained(self):
        if self.retained:
            self.retained.close()
            self.retained.deleteLater()
            self.retained = None
        self.target = self.final_target = None

    def retain_target(self):
        if not self.final_target:
            return
        target = self.final_target
        if self.retained:
            self.retained.close()
            self.retained.deleteLater()
        self.target = self.final_target = target
        self.retained = PointBadge(True, self.color)
        self.retained.trace(
            [self.gesture.points[-1]],
            self.target["box"],
            self.target.get("source"),
            self.target.get("name"),
        )
        self.retained.show()

    def answer(self, command):
        try:
            message = json.loads(command)
        except (TypeError, ValueError):
            message = None
        if isinstance(message, dict) and message.get("event") == "color":
            color = QColor(str(message.get("color", "")))
            if color.isValid() and color.name().lower() == str(message.get("color", "")).lower():
                self.color = color.name()
                for mark in (self.badge, self.retained):
                    if mark:
                        mark.color = QColor(self.color)
                        mark.update()
            return
        if command == "pause":
            self.auto_paused = True
            self.cancel_hover(QCursor.pos())
            return
        if command == "resume":
            self.auto_paused = False
            if self.hover:
                self.hover.block(QCursor.pos())
            return
        if command == "dismiss":
            self.hide_hover_prompt()
            self.clear_retained()
            return
        if command == "quit":
            self.hide_hover_prompt()
            self.clear_retained()
            QApplication.quit()
            return
        if not self.awaiting:
            return
        if command != "capture":
            self.awaiting = False
            return
        if not capture_consent():
            self.awaiting = False
            native.emit_selection(b'{"event":"error","error":"consent"}\n')
            return
        if offer_mac_accessibility():
            self.awaiting = False
            self.clear_retained()
            native.emit_selection(b'{"event":"error","error":"permission"}\n')
            return
        # Let the click-through badge leave the compositor before grabbing pixels.
        QTimer.singleShot(32, self.capture)

    def capture(self):
        end = self.gesture.points[-1]
        screen = QApplication.screenAt(end) or QApplication.primaryScreen()
        try:
            if not native.permission():
                if MAC and not getattr(self, "capture_denied", False):
                    self.capture_denied = True
                    QMessageBox.information(None, "Orbit Lens", t(
                        "Allow Screen Recording for Orbit Lens in System Settings and reopen it.",
                        "Autorize a gravação de tela para o Orbit Lens nos Ajustes do Sistema e reabra o app.",
                    ))
                native.emit_selection(b'{"event":"error","error":"permission"}\n')
                return
            image = screen.grabWindow(0).toImage()
            snapshot = Snapshot(image, screen.geometry().size())
            offset = screen.geometry().topLeft()
            local = [point - offset for point in self.gesture.points]
            swept = self.gesture.bounds.translated(QPoint(-offset.x(), -offset.y()))
            box = swept.adjusted(-10, -10, 10, 10).intersected(snapshot.bounds)
            semantic = None
            if self.final_target:
                semantic = self.final_target["box"].translated(
                    QPoint(-offset.x(), -offset.y())
                ).intersected(snapshot.bounds)
                if min(semantic.width(), semantic.height()) < 6 or not semantic.contains(local[-1]):
                    semantic = None
            if semantic:
                box = semantic
            elif not self.gesture.motion_latched:
                box = semantic_box(screen, end, snapshot) or snapshot.point(local[-1])
            anchor = point_anchor(box if semantic or not self.gesture.motion_latched else None,
                                  swept if self.gesture.motion_latched and not semantic else None, local[-1])
            crop, encoded = snapshot.crop(box)
            ratio = screen.devicePixelRatio()
            origin = screen.geometry().topLeft()
            desktop = origin if sys.platform == "win32" else origin * ratio
            physical = anchor.topLeft() * ratio + desktop
            pointer = local[-1] * ratio + desktop
            source = self.final_target.get("source") if self.final_target else native.source_app(pointer.x(), pointer.y())
            name = self.final_target.get("name") if self.final_target else None
            data = dict(
                event="selection",
                x=physical.x(),
                y=physical.y(),
                width=crop.width(),
                height=crop.height(),
                png=encoded,
                anchorWidth=max(1, round(anchor.width() * ratio)),
                anchorHeight=max(1, round(anchor.height() * ratio)),
                **({"source": source} if source else {}),
                **({"targetName": name} if name else {}),
            )
            self.retain_target()
            native.emit_selection((json.dumps(data, separators=(",", ":")) + "\n").encode("ascii"))
        except Exception:
            native.emit_selection(b'{"event":"error","error":"capture"}\n')
        finally:
            self.awaiting = False


class Overlay(QWidget):
    def __init__(self, owner, screen, image, portal=False):
        super().__init__(
            None, Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint | Qt.Tool
        )
        self.owner, self.screen = owner, screen
        self.setGeometry(screen.geometry())
        self.origin = screen.geometry().topLeft()
        self.setMouseTracking(True)
        self.setCursor(Qt.CrossCursor)
        self.start = None
        self.timeout = QTimer(self)
        self.timeout.setSingleShot(True)
        self.timeout.timeout.connect(self.cancel)
        self.timeout.start(60000)
        size = self.size()
        if portal:
            size = image.size().scaled(size, Qt.KeepAspectRatio)
        self.offset = QPoint(
            (self.width() - size.width()) // 2, (self.height() - size.height()) // 2
        )
        self.frame = Snapshot(image, size)
        self.tip = t(
            "Point and click  ·  Drag for a custom area  ·  Esc",
            "Aponte e clique  ·  Arraste para ajustar  ·  Esc",
        )
        self.rect_pick = QRect()
        self.aim(self.mapFromGlobal(QCursor.pos()))

    def aim(self, p):
        p -= self.offset
        if self.start is not None:
            self.rect_pick = drag_rect(self.start, p).intersected(self.frame.bounds)
        else:
            self.rect_pick = (
                self.frame.point(p) if self.frame.bounds.contains(p) else QRect()
            )
        self.update()

    def paintEvent(self, event):
        if not self.frame:
            return
        painter = QPainter(self)
        painter.fillRect(self.rect(), QColor("#181b2a"))
        painter.drawImage(self.frame.bounds.translated(self.offset), self.frame.image)
        painter.setRenderHint(QPainter.Antialiasing)
        box = self.rect_pick.translated(self.offset)
        if not box.isEmpty():
            painter.setBrush(QColor(77, 119, 255, 44))
            painter.setPen(QPen(QColor("#4668ea"), 2))
            painter.drawRoundedRect(box.adjusted(1, 1, -1, -1), 4, 4)
            self.badge(
                painter,
                box.left(),
                box.top() - 34 if box.top() > 36 else box.bottom() + 5,
                "◉  Orbit Lens",
                True,
            )
        self.badge(
            painter,
            self.width() // 2
            - (painter.fontMetrics().horizontalAdvance(self.tip) + 24) // 2,
            14 if box.bottom() > self.height() - 56 else self.height() - 46,
            self.tip,
            False,
        )
        painter.end()

    def badge(self, painter, x, y, text, blue):
        w = painter.fontMetrics().horizontalAdvance(text) + 24
        box = QRect(
            between(x, 0, self.width() - w), between(y, 0, self.height() - 30), w, 29
        )
        painter.setBrush(QColor("#455cd6" if blue else "#191c32"))
        painter.setPen(Qt.NoPen)
        painter.drawRoundedRect(box, 14, 14)
        painter.setPen(Qt.white)
        painter.drawText(box, Qt.AlignCenter, text)

    def mouseMoveEvent(self, event):
        if self.frame:
            self.aim(event.position().toPoint())

    def mousePressEvent(self, event):
        if event.button() == Qt.RightButton:
            self.cancel()
        elif event.button() == Qt.LeftButton and self.frame:
            pt = event.position().toPoint() - self.offset
            if self.frame.bounds.contains(pt):
                self.start = pt

    def mouseReleaseEvent(self, event):
        if self.start is None or event.button() != Qt.LeftButton or not self.frame:
            return
        end = event.position().toPoint() - self.offset
        box = drag_rect(self.start, end).intersected(self.frame.bounds)
        self.start = None
        if box.width() < 6 and box.height() < 6 and self.frame.bounds.contains(end):
            box = self.frame.point(end)
        if min(box.width(), box.height()) < 6:
            return
        try:
            crop, encoded = self.frame.crop(box)
        except ValueError:
            self.tip = t("Select a smaller area", "Selecione uma área menor")
            self.update()
            return
        target = box.translated(self.offset + self.origin)
        self.release()
        self.owner.chosen(target, self.screen, crop, encoded)

    def release(self):
        self.timeout.stop()
        self.frame = None
        self.hide()
        self.deleteLater()
        self.owner.overlay = None

    def cancel(self):
        if self.frame:
            self.release()
            self.owner.cancel()

    def keyPressEvent(self, event):
        if event.key() == Qt.Key_Escape:
            self.cancel()


STYLE = """
QWidget {color:#191d32;font:14px 'Inter','Segoe UI','Helvetica Neue','DejaVu Sans';}
QFrame#surface {background:#f8f9fe;border:1px solid #cdd4e6;border-radius:21px;}
QLabel {background:transparent;}
QLabel#note {color:#555e78;font-size:12px;}
QLabel#brand {font-size:16px;font-weight:600;}
QLineEdit,QComboBox,QTextBrowser {background:white;border:1px solid #dce0ef;
   selection-background-color:#4757d2;selection-color:white;border-radius:12px;padding:8px;}
QComboBox QAbstractItemView,QMenu {background:white;color:#191d32;selection-background-color:#e9edff;}
QPushButton {background:#e9edf8;border-radius:15px;padding:8px 12px;font-weight:500;}
QPushButton:hover {background:#dce3ff;}
QPushButton#primary {background:qlineargradient(x1:0,y1:0,x2:1,y2:1,stop:0 #365be2,stop:1 #6644cc);color:white;}
QPushButton#primary:hover {background:#3445b4;}
QPushButton:disabled {color:#83889c;}
QLineEdit:focus,QPushButton:focus {border:1px solid #5670ec;}
"""


class Highlight(QWidget):
    """Keep the chosen rectangle in view only while writing the first question."""

    def __init__(self, box):
        super().__init__(
            None,
            Qt.FramelessWindowHint
            | Qt.WindowStaysOnTopHint
            | Qt.Tool
            | Qt.WindowTransparentForInput
            | Qt.WindowDoesNotAcceptFocus,
        )
        self.setAttribute(Qt.WA_TranslucentBackground)
        self.setAttribute(Qt.WA_ShowWithoutActivating)
        self.setGeometry(box)

    def paintEvent(self, _):
        painter = QPainter(self)
        painter.setRenderHint(QPainter.Antialiasing)
        painter.setBrush(QColor(77, 119, 255, 34))
        painter.setPen(QPen(QColor("#4668ea"), 2))
        painter.drawRoundedRect(self.rect().adjusted(1, 1, -1, -1), 4, 4)
        painter.end()


class Panel(QWidget):
    def __init__(self, sidecar=False, testing=False):
        super().__init__(None, Qt.FramelessWindowHint | Qt.WindowStaysOnTopHint)
        self.setWindowTitle("Orbit Lens")
        self.setAttribute(Qt.WA_TranslucentBackground)
        self.setStyleSheet(STYLE)
        self.sidecar, self.testing = sidecar, testing
        self.mark = None
        self.key = self.overlay = self.tray = self.net = self.reply = None
        self.history, self.png, self.crop, self.pending = [], "", None, False
        self.timer = QTimer(self)
        self.timer.setSingleShot(True)
        self.timer.timeout.connect(self.reset)
        self.portal = native.Portal(self)
        self.portal.result.connect(self.portal_done)
        if sidecar:
            return
        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        frame = QFrame()
        frame.setObjectName("surface")
        outer.addWidget(frame)
        layout = QVBoxLayout(frame)
        layout.setContentsMargins(14, 12, 14, 12)
        layout.setSpacing(8)
        self.logo = QLabel()
        self.logo.setPixmap(QIcon(str(ASSET)).pixmap(30, 30))
        self.title = label("Orbit Lens")
        self.title.setObjectName("brand")
        self.title.setWordWrap(False)
        self.title.setMinimumWidth(80)
        self.title.mousePressEvent = self.drag
        self.title.setCursor(Qt.SizeAllCursor)
        self.close_btn = button("×", self.dismiss)
        self.close_btn.setAccessibleName(t("Close", "Fechar"))
        self.new = button("+", self.pick)
        self.new.setToolTip(t("Replace selection", "Trocar seleção"))
        self.new.setAccessibleName(self.new.toolTip())
        self.preview = QPushButton()
        self.preview.setFixedSize(86, 36)
        self.preview.setIconSize(QSize(78, 30))
        self.preview.setToolTip(t("Inspect selection", "Conferir seleção"))
        self.preview.setAccessibleName(self.preview.toolTip())
        self.preview.clicked.connect(self.inspect)
        self.options = QPushButton("···")
        self.options.setAccessibleName(t("Selection options", "Opções do recorte"))
        self.options.setStyleSheet("QPushButton::menu-indicator{image:none;}")
        self.options.setCursor(Qt.PointingHandCursor)
        options = QMenu(self.options)
        options.addAction(t("Copy image", "Copiar imagem"), self.copy_image)
        options.addAction(t("Discard", "Descartar"), self.reset)
        self.options.setMenu(options)
        layout.addLayout(
            line(
                self.logo,
                self.title,
                None,
                self.preview,
                self.new,
                self.options,
                self.close_btn,
            )
        )
        self.intro = label(
            t(
                "Point to a message, cell or event. Click the highlight or drag to select your own area.",
                "Aponte para uma mensagem, célula ou evento. Clique no destaque ou arraste para recortar.",
            )
        )
        layout.addWidget(self.intro)
        self.pick_btn = button(
            t("Select on screen", "Selecionar na tela"), self.pick, True
        )
        layout.addWidget(self.pick_btn)
        self.binding = QComboBox()
        self.binding.addItems(
            [
                "⌥ Space" if MAC else "Alt + Shift + L",
                "⌥ Shift L" if MAC else "Alt + Shift + O",
                t("Button only", "Só botão"),
            ]
        )
        self.binding.setAccessibleName(t("Shortcut", "Atalho"))
        self.binding.currentIndexChanged.connect(self.bind)
        self.hint = label(t("Global shortcut", "Atalho global"))
        layout.addLayout(line(self.hint, self.binding))
        self.transcript = QTextBrowser()
        self.transcript.setOpenLinks(False)
        self.transcript.setFixedHeight(216)
        layout.addWidget(self.transcript)
        self.question = QLineEdit()
        self.question.setMaxLength(2000)
        self.question.setPlaceholderText(
            t("Ask about this selection…", "Pergunte sobre o recorte…")
        )
        self.question.returnPressed.connect(self.send)
        self.submit = button("↑", self.send, True)
        self.submit.setAccessibleName(t("Send", "Enviar"))
        layout.addLayout(line(self.question, self.submit))
        self.mode = QComboBox()
        self.mode.addItems(["Ollama · 127.0.0.1", "OpenAI · gpt-4.1-mini"])
        self.mode.setAccessibleName(t("Assistant", "Assistente"))
        self.setting = QLineEdit()
        self.setting.setMaxLength(512)
        self.mode.currentIndexChanged.connect(self.configure)
        layout.addLayout(line(self.mode, self.setting))
        self.note = label("")
        self.note.setObjectName("note")
        self.note.setFixedWidth(358)
        layout.addWidget(self.note)
        self.notice = label(
            t(
                "One still screen per selection. Only Send shares your crop, question and up to 3 prior turns with the selected model.",
                "Uma captura por seleção. Enviar compartilha o recorte, a pergunta e até 3 trocas anteriores com o modelo escolhido.",
            )
        )
        self.notice.setObjectName("note")
        self.notice.setFixedWidth(358)
        layout.addWidget(self.notice)
        self.setFixedWidth(390)
        self.configure()
        if not testing:
            if QSystemTrayIcon.isSystemTrayAvailable():
                self.tray = QSystemTrayIcon(QIcon(str(ASSET)), self)
                menu = QMenu(self)
                menu.addAction(t("Select on screen", "Selecionar na tela"), self.pick)
                menu.addAction("Orbit Lens", self.present)
                menu.addSeparator()
                menu.addAction(t("Quit", "Sair"), self.close)
                self.tray.setContextMenu(menu)
                self.tray.activated.connect(
                    lambda reason: (
                        self.pick() if reason == QSystemTrayIcon.Trigger else None
                    )
                )
                self.tray.setToolTip("Orbit Lens")
                self.tray.show()
            saved = str(QSettings().value("shortcut", "0"))
            if saved in ("1", "2"):
                self.binding.setCurrentIndex(int(saved))
            else:
                self.bind(0)
        self.refresh()

    def fit(self):
        self.ensurePolished()
        for w in (self.note, self.intro, self.notice):
            w.setFixedWidth(358)
            rect = w.fontMetrics().boundingRect(
                QRect(0, 0, 358, 500), Qt.TextWordWrap, w.text()
            )
            w.setFixedHeight(rect.height() + 3)
        rows = [36, self.note.height()]
        if not self.intro.isHidden():
            rows.extend([self.intro.height(), 36, 40, self.notice.height()])
        else:
            rows.append(40)
        if not self.mode.isHidden():
            rows.append(40)
        if not self.transcript.isHidden():
            rows.append(216)
        self.setFixedHeight(sum(rows) + 26 + 8 * (len(rows) - 1))

    def drag(self, event):
        if event.button() == Qt.LeftButton:
            self.windowHandle().startSystemMove()

    def bind(self, index):
        if self.testing:
            return
        if self.key:
            self.key.close()
            self.key = None
        self.hint.setText(t("Global shortcut", "Atalho global"))
        if index != 2:
            try:
                self.key = native.register(self.pick, bool(index))
            except Exception as error:
                if getattr(error, "winerror", None) == 5:
                    self.hint.setText(
                        t(
                            "Access denied. Use the button.",
                            "Acesso negado. Use o botão.",
                        )
                    )
                else:
                    self.hint.setText(
                        t("Unavailable. Use the button.", "Indisponível. Use o botão.")
                    )
                self.hint.setToolTip(str(error))
        QSettings().setValue("shortcut", str(index))

    def refresh(self):
        active = bool(self.png)
        for w in [self.intro, self.pick_btn, self.binding, self.hint, self.notice]:
            w.setVisible(not active)
        for w in [self.preview, self.new, self.question, self.submit, self.options]:
            w.setVisible(active)
        self.transcript.setVisible(active and bool(self.history or self.reply))
        self.mode.setVisible(not active or not self.setting.text().strip())
        self.setting.setVisible(not self.mode.isHidden())
        self.fit()

    def configure(self):
        cloud = bool(self.mode.currentIndex())
        self.setting.setEchoMode(QLineEdit.Password if cloud else QLineEdit.Normal)
        self.setting.setPlaceholderText(
            t("Session API key", "Chave API da sessão")
            if cloud
            else t("Vision model", "Modelo de visão")
        )
        self.setting.setText("" if cloud else "gemma3:4b")
        self.note.setText(
            t("OpenAI API · usage fees may apply", "API OpenAI · pode haver cobrança")
            if cloud
            else t(
                "Requires Ollama with a vision model on this computer.",
                "Requer Ollama com um modelo de visão neste computador.",
            )
        )
        self.fit()

    def present(self):
        if self.pending or self.overlay:
            return
        self.refresh()
        self.show()
        self.raise_()
        self.activateWindow()
        if self.png:
            self.question.setFocus()

    def pick(self):
        if self.pending or self.overlay or self.reply:
            return
        self.pending = True
        self.remove_mark()
        for view in self.findChildren(QLabel):
            if view.isWindow():
                view.close()
        self.timer.stop()
        self.hide()
        QTimer.singleShot(270, self.begin)

    def begin(self):
        if not self.pending:
            return
        if self.sidecar and not self.testing and not getattr(self, "accepted", False):
            if not capture_consent():
                return self.cancel()
            self.accepted = True
            QTimer.singleShot(300, self.begin)
            return
        self.monitor = (
            QApplication.screenAt(QCursor.pos()) or QApplication.primaryScreen()
        )
        if QApplication.platformName().startswith("wayland") or (
            sys.platform.startswith("linux")
            and os.environ.get("XDG_SESSION_TYPE") == "wayland"
        ):
            self.portal.start()
            return
        try:
            if not native.permission():
                return self.fail(
                    t(
                        "Allow Screen Recording for Orbit Lens in System Settings and reopen it.",
                        "Autorize a gravação de tela para o Orbit Lens nos ajustes e reabra o app.",
                    )
                )
            image = self.monitor.grabWindow(0).toImage()
        except Exception:
            image = QImage()
        self.display(image)

    def portal_done(self, url):
        if not self.pending:
            return
        if not url:
            return self.cancel()
        uri = QUrl(url)
        if uri.isLocalFile() and not uri.host():
            return self.display(QImage(uri.toLocalFile()), True)
        self.fail(
            t(
                "Check your desktop screenshot portal.",
                "Confira o portal de captura do seu sistema.",
            )
        )

    def display(self, image, portal=False):
        if image.isNull():
            return self.fail(
                t(
                    "Cannot capture this screen. Check screen permissions.",
                    "Não foi possível capturar. Verifique as permissões de tela.",
                )
            )
        self.pending = False
        self.overlay = Overlay(self, self.monitor, image, portal)
        if portal:
            self.overlay.showFullScreen()
        else:
            self.overlay.show()
        self.overlay.raise_()
        self.overlay.activateWindow()

    def fail(self, msg):
        self.pending = False
        if self.sidecar:
            QMessageBox.warning(None, "Orbit Lens", msg)
            QApplication.exit(1)
        else:
            self.note.setText(msg)
            self.cancel()

    def cancel(self):
        self.pending = False
        if self.sidecar:
            QApplication.exit(0)
        else:
            if self.png:
                self.timer.start(300000)
            self.present()

    def chosen(self, box, screen, crop, encoded):
        if self.sidecar:
            origin = screen.geometry().topLeft()
            point = (box.topLeft() - origin) * screen.devicePixelRatio()
            point += (
                origin
                if sys.platform == "win32"
                else origin * screen.devicePixelRatio()
            )
            data = dict(
                x=point.x(),
                y=point.y(),
                width=crop.width(),
                height=crop.height(),
                png=encoded,
            )
            try:
                native.emit_selection(json.dumps(data).encode("ascii"))
                QApplication.exit(0)
            except OSError:
                QApplication.exit(1)
            return
        self.clear()
        self.png, self.crop = encoded, crop
        self.target, self.area = box, screen.availableGeometry()
        if not self.testing and not QApplication.platformName().startswith("wayland"):
            self.mark = Highlight(box)
            self.mark.show()
        self.preview.setIcon(QIcon(QPixmap.fromImage(crop)))
        self.timer.start(300000)
        self.destination()
        self.present()
        self.move(anchor(box, self.size(), self.area))

    def destination(self):
        self.note.setText(
            ("OpenAI · gpt-4.1-mini · " + t("paid API", "API paga"))
            if self.mode.currentIndex()
            else "Ollama · 127.0.0.1 · " + self.setting.text()
        )

    def inspect(self):
        if self.crop:
            view = QLabel(self, Qt.Tool | Qt.WindowStaysOnTopHint)
            view.setAttribute(Qt.WA_DeleteOnClose)
            view.setWindowTitle(t("Selected pixels", "Recorte"))
            pix = QPixmap.fromImage(self.crop)
            view.setPixmap(
                pix.scaled(
                    pix.size().boundedTo(self.area.size() * 0.8),
                    Qt.KeepAspectRatio,
                    Qt.SmoothTransformation,
                )
            )
            view.show()
            self.detail = view

    def copy_image(self):
        if self.crop:
            QApplication.clipboard().setImage(self.crop)
            self.note.setText(
                t(
                    "Image copied to your clipboard.",
                    "Imagem copiada para a área de transferência.",
                )
            )
            self.fit()

    def remove_mark(self):
        if self.mark:
            self.mark.close()
            self.mark.deleteLater()
            self.mark = None

    def changeEvent(self, event):
        from PySide6.QtCore import QEvent

        if event.type() == QEvent.ActivationChange and not self.isActiveWindow():
            self.remove_mark()
        super().changeEvent(event)

    def clear(self):
        self.remove_mark()
        self.timer.stop()
        self.history.clear()
        self.question.clear()
        self.transcript.clear()
        self.preview.setIcon(QIcon())
        self.png, self.crop = "", None
        for w in self.findChildren(QLabel):
            if w.isWindow():
                w.close()
        self.abort()

    def reset(self):
        self.clear()
        self.configure()
        self.present()

    def dismiss(self):
        if self.png:
            self.reset()
        else:
            self.close()

    def keyPressEvent(self, event):
        if event.key() == Qt.Key_Escape:
            self.dismiss()

    def closeEvent(self, event):
        if not self.sidecar:
            self.clear()
            self.setting.clear()
        if self.key:
            self.key.close()
        if self.tray:
            self.tray.hide()
        QApplication.quit()

    def abort(self):
        if self.reply:
            reply, self.reply = self.reply, None
            reply.abort()
        if self.net:
            self.net.deleteLater()
            self.net = None
        self.mode.setEnabled(True)
        self.setting.setEnabled(True)
        self.question.setEnabled(True)
        self.submit.setText("↑")
        self.submit.setAccessibleName(t("Send", "Enviar"))
        self.new.setEnabled(True)

    def send(self):
        if self.reply:
            self.abort()
            self.transcript.setHtml(self.render())
            self.destination()
            self.refresh()
            return
        q = self.question.text().strip()
        key = self.setting.text().strip()
        cloud = bool(self.mode.currentIndex())
        if not self.png or not q:
            self.question.setFocus()
            return
        if (
            not key
            or not key.isascii()
            or not key.isprintable()
            or (not cloud and "cloud" in key.lower())
        ):
            self.note.setText(
                t(
                    "Enter a valid API key or local vision model.",
                    "Verifique a chave ou o modelo local.",
                )
            )
            self.setting.show()
            self.mode.show()
            self.fit()
            return
        self.remove_mark()
        self.mode.setEnabled(False)
        self.setting.setEnabled(False)
        body = assistant_api.payload(cloud, key, self.png, self.history, q)
        self.net, self.reply = assistant_api.post(self, cloud, key, body)
        reply = self.reply
        self.question.setEnabled(False)
        self.new.setEnabled(False)
        self.submit.setText("■")
        self.submit.setAccessibleName(t("Stop", "Parar"))
        self.transcript.setHtml(self.render() + self.bubble(q, True) + "<p>● · ·</p>")
        self.note.setText(t("Reading selection…", "Lendo o recorte…"))
        self.timer.start(300000)
        self.refresh()
        self.move(anchor(self.target, self.size(), self.area))
        self.transcript.verticalScrollBar().setValue(
            self.transcript.verticalScrollBar().maximum()
        )

        def finish():
            if reply is not self.reply:
                return
            try:
                if (
                    reply.error() != reply.NetworkError.NoError
                    or reply.bytesAvailable() > 2000000
                ):
                    raise ValueError()
                result = assistant_api.answer(json.loads(bytes(reply.readAll())), cloud)
                if not result:
                    raise ValueError()
                self.history.append((q, result))
                self.history = self.history[-3:]
                self.question.clear()
                self.destination()
            except (KeyError, TypeError, AttributeError, ValueError):
                self.note.setText(
                    t(
                        "OpenAI unavailable. Check your API key and quota.",
                        "OpenAI indisponível. Confira a chave e o saldo.",
                    )
                    if cloud
                    else t(
                        "No answer. Check Ollama and the installed vision model or copy the image.",
                        "Sem resposta. Verifique o Ollama e o modelo instalado ou copie o recorte.",
                    )
                )
                if not self.history:
                    self.mode.show()
                    self.setting.show()
            self.abort()
            self.transcript.setHtml(self.render())
            self.present()
            if not self.history:
                self.mode.show()
                self.setting.show()
                self.fit()
            self.move(anchor(self.target, self.size(), self.area))
            self.transcript.verticalScrollBar().setValue(
                self.transcript.verticalScrollBar().maximum()
            )

        reply.finished.connect(finish)

    @staticmethod
    def bubble(text, mine):
        align, bg, color = (
            ("right", "#4759ce", "#ffffff") if mine else ("left", "#eef1fb", "#1b2133")
        )
        safe = html.escape(text).replace("\n", "<br>")
        return f'<p align="{align}" style="background-color:{bg};color:{color};padding:8px">{safe}</p>'

    def render(self):
        return "".join(
            self.bubble(q, True) + self.bubble(a, False) for q, a in self.history
        )


def smoke():
    image = QImage(800, 600, QImage.Format_RGB32)
    image.fill(Qt.white)
    painter = QPainter(image)
    painter.fillRect(QRect(120, 60, 180, 45), QColor("#eee0fb"))
    painter.end()
    snap = Snapshot(image, image.size())
    rect = snap.point(QPoint(201, 78))
    if not rect.contains(QPoint(201, 78)) or abs(rect.width() - 180) > 12:
        raise RuntimeError(f"Detection: {rect}")
    crop, data = snap.crop(rect)
    panel = Panel(testing=True)
    panel.chosen(rect, QApplication.primaryScreen(), crop, data)
    if (
        not data.startswith("iVBORw0KGgo")
        or panel.preview.icon().isNull()
        or panel.logo.pixmap().isNull()
    ):
        raise RuntimeError("PNG or icon")
    panel.clear()
    if panel.png or panel.crop:
        raise RuntimeError("Retention")
    if "--pipe-test" in sys.argv:
        native.emit_selection(
            json.dumps(
                dict(x=0, y=0, width=crop.width(), height=crop.height(), png=data)
            ).encode()
        )
    return 0


def point_pipe_smoke():
    """Packaged GUI pipe handshake; deliberately touches no keyboard, pointer or screen."""
    for command in native.command_lines():
        if command == "capture":
            native.emit_selection(
                b'{"event":"selection","x":10,"y":20,"width":8,"height":8,'
                b'"png":"iVBORw0KGgoSYNTHETIC"}\n'
            )
            return 0
        if command == "quit":
            return 0
    return 0


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--transcribe":
        from speech import transcribe
        return transcribe(sys.argv[2])
    if "--point-pipe-test" in sys.argv:
        return point_pipe_smoke()
    if "--self-test" in sys.argv or sys.argv[1:] == ["--computer-pipe-test"]:
        os.environ["QT_QPA_PLATFORM"] = "offscreen"
    if sys.platform.startswith("linux") and sys.argv[1:] == ["--computer-use"] and os.environ.get("WAYLAND_DISPLAY"):
        # Keep the overlay on the selected compositor, never silently switch to Xwayland.
        os.environ["QT_QPA_PLATFORM"] = "wayland"
    app = QApplication(sys.argv[:1])
    app.setOrganizationName("Cyryx Labs")
    app.setApplicationName("Orbit Lens")
    app.setWindowIcon(QIcon(str(ASSET)))
    app.setQuitOnLastWindowClosed(False)
    if "--self-test" in sys.argv:
        return smoke()
    if sys.argv[1:] == ["--computer-pipe-test"]:
        from computer_session import emit, input_pipe, parse_proposal

        sample = parse_proposal(input_pipe().readline(1024).decode("ascii"))
        if sample != {"op": "move", "x": 1, "y": 1}:
            return 2
        emit("pipe-ok")
        return 0
    if sys.argv[1:] == ["--computer-use"]:
        from computer_session import run

        return run(app)
    if "--point-daemon" in sys.argv:
        daemon = PointDaemon(automatic="--auto" in sys.argv)
        return app.exec()
    panel = Panel("--select" in sys.argv)
    if panel.sidecar:
        QTimer.singleShot(0, panel.pick)
    else:
        panel.present()
    return app.exec()


if __name__ == "__main__":
    sys.exit(main())
