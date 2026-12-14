"""Supervised desktop session. Sole peer is the local Orbit process via inherited pipes."""

import ctypes as c
import json
import os
import sys
import time
import select
from pathlib import Path
import unicodedata
from PySide6.QtCore import Qt, QRect, QPoint, QObject, QTimer
from PySide6.QtGui import QIcon, QCursor, QColor, QPainter, QPen, QPixmap
from PySide6.QtWidgets import (
    QApplication,
    QWidget,
    QLabel,
    QPushButton,
    QVBoxLayout,
    QHBoxLayout,
    QPlainTextEdit,
    QCheckBox,
)
import native
from computer_input import NAV, Changed, PartialClick, device
from target import Snapshot
from computer_safety import InputHistory, leaked_tool_tag
from computer_wayland import Wayland

CLICK_OPS = {"click", "right_click", "double_click", "type"}


def parse_proposal(raw):
    def unique(pairs):
        if len(dict(pairs)) != len(pairs):
            raise ValueError()
        return dict(pairs)

    if not isinstance(raw, str) or len(raw) > 8000:
        raise ValueError()
    obj = json.loads(raw, object_pairs_hook=unique)
    if not isinstance(obj, dict):
        raise ValueError()
    op = obj.get("op")
    fields = {"op"}
    if op not in (
        "move",
        "type",
        "click",
        "double_click",
        "right_click",
        "scroll",
        "handoff",
        "done",
        "key",
        "wait",
        "drag",
    ):
        raise ValueError()
    if op in ("type", "done", "handoff"):
        fields.add("text")
        text = obj.get("text")
        if (
            not isinstance(text, str)
            or not text.strip()
            or len(text) > (300 if op == "type" else 800)
            or (op == "type" and leaked_tool_tag(text))
            or any(
                unicodedata.category(ch)[0] == "C" or ch in "\u2028\u2029"
                for ch in text
            )
        ):
            raise ValueError()
    if op == "key":
        fields.add("key")
        if not isinstance(obj.get("key"), str) or obj["key"] not in NAV:
            raise ValueError()
    if op == "drag":
        fields.update(("toX", "toY"))
        for key in ("toX", "toY"):
            if type(obj.get(key)) is not int or not 0 <= obj[key] <= 999:
                raise ValueError()
    if op not in ("done", "handoff", "wait", "key"):
        fields.update(("x", "y"))
        for key in ("x", "y"):
            if type(obj.get(key)) is not int or not 0 <= obj[key] <= 999:
                raise ValueError()
    if op == "scroll":
        fields.add("delta")
        if type(obj.get("delta")) is not int or not 1 <= abs(obj["delta"]) <= 3:
            raise ValueError()
    if fields != set(obj):
        raise ValueError()
    return obj


def emit(event, **values):
    native.emit_selection(
        (json.dumps(dict(event=event, **values), ensure_ascii=True) + "\n").encode(
            "ascii"
        )
    )


def input_pipe():
    if sys.stdin is not None:
        return sys.stdin.buffer.raw
    if sys.platform == "win32":
        import msvcrt

        k = c.WinDLL("kernel32")
        k.GetStdHandle.restype = c.c_void_p
        handle = c.c_void_p(k.GetStdHandle(-10))
        if k.GetFileType(handle) != 3:
            raise OSError()
        return os.fdopen(
            msvcrt.open_osfhandle(handle.value, os.O_RDONLY | os.O_BINARY),
            "rb",
            buffering=0,
        )
    return os.fdopen(0, "rb", buffering=0, closefd=False)


def point(rect, obj):
    return QPoint(
        rect.left() + round(obj["x"] * (rect.width() - 1) / 999),
        rect.top() + round(obj["y"] * (rect.height() - 1) / 999),
    )


class Region(QWidget):
    def __init__(self, owner):
        super().__init__(
            None,
            Qt.Tool
            | Qt.FramelessWindowHint
            | Qt.WindowStaysOnTopHint
            | Qt.WindowDoesNotAcceptFocus,
        )
        self.setAttribute(Qt.WA_ShowWithoutActivating)
        self.setAttribute(Qt.WA_TranslucentBackground)
        self.owner = owner
        self.setGeometry(owner.screen.geometry())
        self.setCursor(Qt.CrossCursor)
        self.start = None
        self.rect_pick = QRect()

    def paintEvent(self, _):
        p = QPainter(self)
        p.fillRect(self.rect(), QColor(18, 25, 50, 80))
        if not self.rect_pick.isEmpty():
            # Keep a non-zero alpha so Windows still routes pointer events here.
            p.setCompositionMode(QPainter.CompositionMode_Source)
            p.fillRect(self.rect_pick, QColor(18, 25, 50, 1))
            p.setCompositionMode(QPainter.CompositionMode_SourceOver)
            p.setPen(QPen(QColor("#799bff"), 3))
            p.drawRect(self.rect_pick)
        p.end()

    def mousePressEvent(self, event):
        if event.button() != Qt.LeftButton:
            self.owner.finish()
            return
        self.start = event.position().toPoint()

    def mouseMoveEvent(self, event):
        if self.start is not None:
            self.rect_pick = (
                QRect(self.start, event.position().toPoint())
                .normalized()
                .intersected(self.rect())
            )
            self.update()

    def mouseReleaseEvent(self, event):
        if self.start is None or self.owner.closed:
            return
        self.mouseMoveEvent(event)
        rect = self.rect_pick.translated(self.geometry().topLeft())
        self.start = None
        if min(rect.width(), rect.height()) < 50 or rect.intersects(
            self.owner.bar.geometry().adjusted(-6, -6, 6, 6)
        ):
            self.rect_pick = QRect()
            self.update()
            self.owner.note.setText(
                self.owner.t(
                    "Try again outside the bar. Select at least 50 × 50.",
                    "Tente de novo fora da barra. Selecione ao menos 50 × 50.",
                )
            )
            return
        if self.owner.portal and self.size() != self.owner.screen.geometry().size():
            return self.owner.finish("changed")
        self.owner.dock.hide()
        self.hide()
        self.owner.rect = rect
        self.owner.after(300, self.owner.observe)


class Session(QObject):
    def __init__(self, config, io):
        super().__init__()
        self.io = io
        self.portal = io.portal if isinstance(io, Wayland) else None
        self.config = config
        self.pt = config["pt"]
        self.closed = False
        self.waiting = False
        self.command = None
        self.frame = None
        self.rect = None
        self.steps = 0
        self.app_name = ""
        self.history = InputHistory()
        self.region = None
        self.key = None

        self.bar = QWidget(
            None,
            Qt.Tool
            | Qt.FramelessWindowHint
            | Qt.WindowStaysOnTopHint
            | Qt.WindowDoesNotAcceptFocus,
        )
        self.bar.setAttribute(Qt.WA_ShowWithoutActivating)
        self.bar.setWindowTitle("Orbit · Computer use")
        self.bottom = False
        dark = QApplication.styleHints().colorScheme() == Qt.ColorScheme.Dark
        bg, ink, muted, edge = (
            ("#17181c", "#f6f6f7", "#252629", "#43444a")
            if dark
            else ("#ffffff", "#191a1d", "#f4f4f5", "#dedee2")
        )
        self.bar.setObjectName("controller")
        self.bar.setStyleSheet(f"""
        QWidget {{background:{bg};color:{ink};font-size:14px;}}
        QWidget#controller {{border:1px solid {edge};}}
        QPushButton {{background:{ink};color:{bg};border-radius:17px;padding:8px 15px;font-weight:600;}}
        QPushButton#stop {{background:#be2846;color:white;}}
        QPushButton#dock {{background:{muted};color:{ink};}}
        QPushButton:hover, QPushButton#dock:hover {{background:#445acc;color:white;}}
        QPushButton#stop:hover {{background:#981b35;}}
        QPlainTextEdit {{background:{muted};border:none;border-radius:10px;padding:6px;}}
        """)
        layout = QVBoxLayout(self.bar)
        layout.setContentsMargins(12, 10, 12, 10)
        layout.setSpacing(8)
        row = QHBoxLayout()
        row.setSpacing(8)
        logo = QLabel()
        asset = Path(__file__).resolve().parent / (
            "orbit.png" if getattr(sys, "frozen", False) else "../src/lens/orbit.png"
        )
        logo.setPixmap(QIcon(str(asset)).pixmap(30, 30))
        logo.setAccessibleName("Orbit")
        row.addWidget(logo)
        self.note = QLabel()
        self.note.setTextFormat(Qt.PlainText)
        self.note.setWordWrap(True)
        row.addWidget(self.note, 1)
        self.dock = QPushButton()
        self.dock.setObjectName("dock")
        self.dock.setFocusPolicy(Qt.NoFocus)
        self.dock.clicked.connect(lambda: self.guard(self.switch_edge))
        row.addWidget(self.dock)
        self.go = QPushButton()
        self.go.setFocusPolicy(Qt.NoFocus)
        self.go.clicked.connect(lambda: self.guard(self.advance))
        row.addWidget(self.go)
        stop = QPushButton(self.t("Stop", "Parar"))
        stop.setObjectName("stop")
        stop.setFocusPolicy(Qt.NoFocus)
        stop.clicked.connect(lambda: self.finish())
        row.addWidget(stop)
        for control in (self.dock, self.go, stop):
            control.setCursor(Qt.PointingHandCursor)
            control.setFixedHeight(34)
        layout.addLayout(row)
        preview = QHBoxLayout()
        self.preview = QLabel()
        self.preview.hide()
        preview.addWidget(self.preview)
        self.details = QPlainTextEdit()
        self.details.setReadOnly(True)
        self.details.setFixedHeight(96)
        preview.addWidget(self.details, 1)
        layout.addLayout(preview)
        # Local opt-in only. It cannot be enabled by the workspace, model or
        # a remembered device grant. It expires with this process.
        self.automatic = False
        self.opt_in = QCheckBox(
            self.t(
                "Apply clicks, drags, scrolling, keys and task text after 4 s. Trusted areas only.",
                "Aplicar cliques, arrastes, rolagem, teclas e texto da tarefa após 4 s. Só em áreas confiáveis.",
            )
        )
        self.opt_in.setFocusPolicy(Qt.NoFocus)
        self.opt_in.setCursor(Qt.PointingHandCursor)
        layout.addWidget(self.opt_in)
        self.screen = (
            QApplication.screenAt(QCursor.pos()) or QApplication.primaryScreen()
        )
        self.note.setText(
            self.t(
                "Orbit · Computer use   /   Stop with Ctrl + Shift + F8",
                "Orbit · Computer use   /   Parar com Ctrl + Shift + F8",
            )
        )
        self.details.setPlainText(
            f"{config['agent']} · {config['provider']} / {config['model']}\n"
            + self.t(
                "Only your selected area goes to your AI plan. Avoid secrets. Switch to your app after starting.",
                "Só a área selecionada vai para o seu plano de IA. Evite dados sensíveis. Após iniciar, mude de aplicativo.",
            )
            + "\n"
            + config["goal"]
        )
        self.go.setText(self.t("Choose area", "Escolher área"))
        self.phase = "ready"
        self.place()

    def place(self):
        area = self.screen.availableGeometry()
        width = min(area.width(), 720)
        self.bar.setFixedWidth(width)
        self.dock.setText(
            self.t("Move up", "Mover acima")
            if self.bottom
            else self.t("Move down", "Mover abaixo")
        )
        self.bar.adjustSize()
        y = area.bottom() + 1 - self.bar.height() - 6 if self.bottom else area.y() + 6
        self.bar.move(area.x() + (area.width() - width) // 2, y)

    def switch_edge(self):
        if self.rect is not None or self.phase not in ("ready", "select"):
            return
        self.bottom = not self.bottom
        self.place()
        self.bar.raise_()

    def t(self, en, pt):
        return pt if self.pt else en

    def guard(self, fn):
        if self.closed:
            return

        try:
            fn()
        except Changed as error:
            if isinstance(error, PartialClick) or self.history.in_flight:
                self.return_to_user()
            else:
                self.finish("changed")
        except (ValueError, TypeError, KeyError):
            self.finish("invalid")
        except Exception:
            self.finish("permission")

    def return_to_user(self):
        self.finish("handoff", self.t(
            "Check the destination. Orbit did not repeat the previous input.",
            "Confira o destino. O Orbit não repetiu a ação anterior.",
        ))

    def after(self, ms, fn):
        QTimer.singleShot(ms, lambda: self.guard(fn))

    def start(self):
        if self.portal:
            self.opt_in.hide()
            self.dock.hide()
            self.note.setText("Orbit · Wayland  /  " + self.t("Stop", "Parar") + " · " + self.portal.trigger)
            self.bar.setWindowTitle(self.note.text())
            self.place()
        else:
            self.key = native.register(self.finish, 2)
        self.bar.show()
        self.after(590000, self.finish)
        self.after(100, self.watch)

    def watch(self):
        if self.portal and self.portal.closed.is_set():
            return self.finish()
        if not self.bar.isVisible() or self.bar.isMinimized():
            return self.finish()
        if self.rect is not None:
            self.io.check()
            if self.bar.geometry().intersects(
                self.rect
            ) or not self.screen.geometry().contains(self.rect):
                raise Changed()
        self.after(100, self.watch)

    def finish(self, state="stopped", text=""):
        if self.closed:
            return
        self.closed = True

        self.frame = None
        try:
            if self.key:
                self.key.close()
            emit(state, text=text)
        finally:
            self.io.close()
            self.bar.hide()
            if self.region:
                self.region.hide()
            QApplication.quit()

    def advance(self):
        if self.phase == "counting":
            self.automatic = False
            self.phase = "review"
            self.note.setText(self.t("Manual review", "Revisão manual"))
            self.go.setText(self.t("Apply", "Aplicar"))
            return
        self.go.hide()
        self.preview.hide()
        self.details.setPlainText(self.config["goal"])
        if self.phase == "ready":
            self.automatic = not self.portal and self.opt_in.isChecked()
            self.opt_in.hide()
            self.place()
            self.phase = "select"
            self.countdown(5)
        elif self.phase == "share":
            self.phase = "observing"
            self.send_frame()
        elif self.phase == "review":
            self.phase = "acting"
            self.act()

    def countdown(self, n):
        if n:
            self.note.setText(
                self.t(
                    f"Focus the destination app and point to its display · {n}",
                    f"Ative a janela de destino e aponte para seu monitor · {n}",
                )
            )
            self.after(1000, lambda: self.countdown(n - 1))
            return
        self.screen = (
            QApplication.screenAt(QCursor.pos()) or QApplication.primaryScreen()
        )
        self.io.pin()
        self.app_name = self.io.app_label()
        self.note.setText(
            (self.app_name + "  ·  " if self.app_name else "")
            + self.t(
                "Drag outside the bar. Right-click to cancel.",
                "Arraste fora da barra. Clique direito para cancelar.",
            )
        )
        self.place()
        self.region = Region(self)
        if self.portal:
            self.region.showFullScreen()
        else:
            self.region.show()
        self.bar.raise_()

    def grab(self):
        self.io.check()
        rect = self.rect.translated(-self.screen.geometry().topLeft())
        if self.rect.intersects(
            self.bar.geometry()
        ) or not self.screen.geometry().contains(self.rect):
            raise Changed()
        if self.portal:
            if len(QApplication.screens()) != 1 or self.screen.devicePixelRatio() != 1:
                raise Changed()
            self.io.area = rect
            img = self.portal.capture(rect)
        else:
            img = self.screen.grabWindow(
                0, rect.x(), rect.y(), rect.width(), rect.height()
            ).toImage()
        self.io.check()
        if img.isNull():
            raise Changed()
        return img

    def observe(self):
        if self.steps >= 12:
            self.finish(
                "handoff",
                self.t(
                    "Step limit reached. Review the result.",
                    "Limite de ações atingido. Confira o resultado.",
                ),
            )
            return
        self.note.setText(
            self.t("Reviewing the selected area", "Analisando a área selecionada")
            + f" · {self.steps + 1}/12"
        )
        self.frame = self.grab()
        self.history.in_flight = False
        if self.portal:
            self.phase = "share"
            self.preview.setPixmap(QPixmap.fromImage(self.frame).scaled(
                300, 146, Qt.KeepAspectRatio, Qt.SmoothTransformation
            ))
            self.preview.show()
            self.note.setText(self.t("Check the crop before sharing", "Confira o recorte antes de enviar"))
            self.go.setText(self.t("Share crop", "Enviar recorte"))
            self.go.show()
            self.place()
            emit("review")
            return
        self.send_frame()

    def send_frame(self):
        if self.portal:
            if self.portal.closed.is_set():
                return self.finish()
            self.io.check()
        snap = Snapshot(self.frame, self.rect.size())
        _, data = snap.crop(snap.bounds)
        if self.portal and self.portal.closed.is_set():
            return self.finish()
        self.waiting = True
        emit("frame", data=data, advancedClicks=True)

    def propose(self, raw):
        if not self.waiting:
            raise ValueError()
        self.waiting = False
        obj = parse_proposal(raw)
        op = obj["op"]
        if op in ("done", "handoff"):
            self.finish(op, obj["text"])
            return
        self.command = obj
        if op == "wait":
            self.note.setText(
                self.t("Waiting for the app…", "Aguardando o aplicativo…")
            )
            self.after(900, self.completed)
            return
        self.position = self.rect.center() if op == "key" else point(self.rect, obj)
        self.end = (
            point(self.rect, {"x": obj["toX"], "y": obj["toY"]})
            if op == "drag"
            else None
        )
        if op in CLICK_OPS and self.history.repeated(self.frame, self.position, op):
            return self.return_to_user()
        self.preview.setPixmap(self.marked_preview())
        self.preview.show()
        if op == "type" and hasattr(self.io, "code"):
            for ch in obj["text"]:
                self.io.code(ch)
        if op == "move" and not self.portal:
            self.preview.hide()
            return self.act()
        self.phase = "review"
        self.note.setText(
            self.t("Review next action", "Confira a ação") + f" · {self.steps + 1}/12"
        )
        verb = {
            "type": self.t("Click and type", "Clicar e digitar"),
            "scroll": self.t("Scroll", "Rolar"),
            "move": self.t("Move pointer", "Mover ponteiro"),
            "click": self.t("Click", "Clicar"),
            "double_click": self.t("Double-click", "Clique duplo"),
            "right_click": self.t("Right-click", "Clique direito"),
            "key": self.t("Press key", "Pressionar tecla"),
            "drag": self.t("Drag", "Arrastar"),
        }[op]
        if self.app_name:
            verb = self.app_name + "  ·  " + verb
        if op == "key":
            self.details.setPlainText(f"{verb} · {obj['key'].upper()}")
        else:
            detail = obj.get("text", "")
            if op == "scroll":
                verb = (
                    self.t("Scroll up", "Rolar para cima")
                    if obj["delta"] > 0
                    else self.t("Scroll down", "Rolar para baixo")
                )
                verb += f" × {abs(obj['delta'])}"
            if self.end is not None:
                detail = f"→ ({self.end.x()}, {self.end.y()})"
            self.details.setPlainText(
                f"{verb} ({self.position.x()}, {self.position.y()})\n{detail}"
            )
        if op in ("double_click", "right_click") or (
            op == "type" and not self.literal_entry(obj["text"])
        ):
            self.automatic = False
        if self.automatic:
            self.phase = "counting"
            self.go.setText(self.t("Review manually", "Revisar manualmente"))
        else:
            self.go.setText(self.t("Apply", "Aplicar"))
        self.go.show()
        self.details.show()
        self.place()
        if self.bar.geometry().intersects(self.rect):
            self.details.hide()
            self.bar.adjustSize()
            self.finish("changed")
            return
        emit("review")
        if self.phase == "counting":
            self.review_pointer = QCursor.pos()
            self.review_since = time.monotonic()
            self.tick(obj, 4)

    def literal_entry(self, text):
        # Generated text and command-like strings always need manual review.
        return (
            0 < len(text) <= 80
            and text in self.config["goal"]
            and text[0].isalnum()
            and all(ch.isalnum() or ch in " -_.,'" for ch in text)
        )

    def tick(self, action, seconds):
        if self.closed or self.phase != "counting" or self.command is not action:
            return
        if not self.bar.isVisible() or self.bar.isMinimized():
            return self.finish()
        self.io.check()
        if seconds:
            self.note.setText(
                self.t(
                    f"Applying in {seconds} s · Stop anytime",
                    f"Aplicar em {seconds} s · Pare quando quiser",
                )
            )
            self.after(1000, lambda: self.tick(action, seconds - 1))
            return
        pointer = QCursor.pos()
        if (
            pointer != self.review_pointer
            or self.bar.geometry().contains(pointer)
            or time.monotonic() - self.review_since > 6
            or self.io.buttons_down()
        ):
            # Defer to the user on takeover or after a delayed/resumed timer.
            self.advance()
            return
        self.phase = "review"
        self.advance()

    def marked_preview(self):
        frame = self.frame.copy()
        frame.setDevicePixelRatio(1)
        scale = frame.width() / self.rect.width()
        pos = (self.position - self.rect.topLeft()) * scale
        if self.end is not None or self.command["op"] == "key":
            pix = QPixmap.fromImage(frame).scaled(
                174, 96, Qt.KeepAspectRatio, Qt.SmoothTransformation
            )
            if self.end is not None:
                p = QPainter(pix)
                p.setPen(QPen(QColor("#e92b51"), 2))
                a = pos * (pix.width() / frame.width())
                b = (self.end - self.rect.topLeft()) * (pix.width() / self.rect.width())
                p.drawLine(a, b)
                p.drawEllipse(a, 3, 3)
                p.drawEllipse(b, 6, 6)
                p.end()
            return pix
        area = QRect(0, 0, min(260, frame.width()), min(140, frame.height()))
        area.moveLeft(
            max(0, min(pos.x() - area.width() // 2, frame.width() - area.width()))
        )
        area.moveTop(
            max(0, min(pos.y() - area.height() // 2, frame.height() - area.height()))
        )
        preview = QPixmap.fromImage(frame.copy(area))
        p = QPainter(preview)
        p.setPen(QPen(QColor("#e92b51"), 3))
        p.drawEllipse(pos - area.topLeft(), 10, 10)
        p.end()
        return preview.scaled(174, 96, Qt.KeepAspectRatio, Qt.SmoothTransformation)

    def act(self):
        # Recheck the actual target patch after waiting for the model or human.
        current = self.grab()
        pos = self.position - self.rect.topLeft()
        x = round(pos.x() * current.width() / self.rect.width())
        y = round(pos.y() * current.height() / self.rect.height())
        patch = QRect(x - 18, y - 18, 37, 37).intersected(current.rect())
        if current.size() != self.frame.size() or current.copy(
            patch
        ) != self.frame.copy(patch):
            raise Changed()
        op = self.command["op"]
        if (
            self.portal or self.automatic or op in ("key", "drag", "double_click", "right_click")
        ) and current != self.frame:
            raise Changed()
        if (
            self.automatic
            and op != "move"
            and (QCursor.pos() != self.review_pointer or self.io.buttons_down())
        ):
            raise Changed()
        if op == "key":
            self.io.key(self.command["key"])
            return self.completed()
        self.io.point(self.position)
        if op == "drag":
            self.io.drag(self.end)
            return self.completed()
        if op in CLICK_OPS:
            self.io.mouse(0, "click" if op == "type" else op)
            self.history.record(current, patch, self.position, op)
            self.io.check()
        elif op == "scroll":
            self.io.mouse(self.command["delta"])
        if op == "type":
            self.after(180, lambda: self.write_char(0))
        else:
            self.completed()

    def write_char(self, i):
        text = self.command["text"]
        if i < len(text):
            # A different field can receive focus inside the same window.
            # Yield to the user before dispatching another character.
            try:
                self.io.check_pointer()
            except Changed:
                return self.finish()
            self.io.type_char(text[i])
            self.after(18, lambda: self.write_char(i + 1))
        else:
            self.completed()

    def completed(self):
        self.steps += 1
        emit("acted", op=self.command["op"])
        self.note.setText(self.t("Checking result…", "Conferindo o resultado…"))
        self.after(650, self.observe)


def run(app):
    try:
        pipe = input_pipe()
        config = json.loads(pipe.readline(16384))
        io = device()
        session = Session(config, io)
        session.start()
    except PermissionError as err:
        emit(
            str(err)
            if str(err) in ("accessibility", "screenRecording")
            else "permission"
        )
        return 1
    except Exception:
        emit("permission")
        return 1

    pending = bytearray()

    def receive():
        if sys.platform == "win32":
            import msvcrt

            available = c.c_ulong()
            handle = c.c_void_p(msvcrt.get_osfhandle(pipe.fileno()))
            if not c.windll.kernel32.PeekNamedPipe(
                handle, None, 0, None, c.byref(available), None
            ):
                return session.finish()
            if not available.value:
                return
        elif not select.select([pipe], [], [], 0)[0]:
            return
        chunk = os.read(pipe.fileno(), 8192)
        if not chunk:
            return session.finish()
        pending.extend(chunk)
        if len(pending) > 48000:
            return session.finish("invalid")
        if b"\n" in pending:
            session.propose(json.loads(pending)["proposal"])
            pending.clear()

    timer = QTimer(session)
    timer.timeout.connect(lambda: session.guard(receive))
    timer.start(30)
    return app.exec()
