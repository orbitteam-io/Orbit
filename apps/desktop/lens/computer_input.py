"""Foreground-only input. No global keystroke readers, shell commands or clipboard."""

import ctypes as c
import os
import sys
import time

from PySide6.QtGui import QCursor
from computer_safety import clean_app_name


class Changed(Exception):
    pass


class PartialClick(Changed):
    """The first half of a double-click may already have had an effect."""


# Only navigation within the active application. No shortcuts, Enter or function keys.
NAV = {
    "left": (0x25, "Left", 123),
    "right": (0x27, "Right", 124),
    "up": (0x26, "Up", 126),
    "down": (0x28, "Down", 125),
    "tab": (9, "Tab", 48),
    "pageup": (0x21, "Page_Up", 116),
    "pagedown": (0x22, "Page_Down", 121),
}


class Device:
    def close(self):
        pass

    def pin(self):
        self.target = self.focus()
        if not self.target:
            raise Changed()

    def check(self):
        if not self.target or self.focus() != self.target:
            raise Changed()

    def app_label(self):
        self.check()
        try:
            name = clean_app_name(self.app_name())
        except Exception:
            name = ""
        self.check()
        return name

    def point(self, position):
        self.check()
        # Never turn an in-progress human click into a drag, including on Stop.
        if self.buttons_down():
            raise Changed()
        QCursor.setPos(position)
        self.expected = position
        self.check_pointer()

    def check_pointer(self):
        self.check()
        if self.buttons_down() or QCursor.pos() != self.expected:
            raise Changed()


class Windows(Device):
    def __init__(self):
        from ctypes import wintypes as w

        self.user = u = c.WinDLL("user32", use_last_error=True)
        u.GetForegroundWindow.restype = w.HWND
        u.WindowFromPoint.argtypes = [w.POINT]
        u.WindowFromPoint.restype = w.HWND
        u.GetAncestor.argtypes = [w.HWND, w.UINT]
        u.GetAncestor.restype = w.HWND
        u.GetWindowThreadProcessId.argtypes = [w.HWND, c.POINTER(w.DWORD)]
        self.pt = w.POINT()
        self.owner_pid = None

        class Mouse(c.Structure):
            _fields_ = [
                ("x", w.LONG),
                ("y", w.LONG),
                ("data", w.DWORD),
                ("flags", w.DWORD),
                ("time", w.DWORD),
                ("extra", c.c_size_t),
            ]

        class Key(c.Structure):
            _fields_ = [
                ("vk", w.WORD),
                ("scan", w.WORD),
                ("flags", w.DWORD),
                ("time", w.DWORD),
                ("extra", c.c_size_t),
            ]

        class Data(c.Union):
            _fields_ = [("mouse", Mouse), ("key", Key)]

        class Input(c.Structure):
            _fields_ = [("type", w.DWORD), ("data", Data)]

        self.Input = Input

    def pin(self):
        super().pin()
        pid = c.c_ulong()
        if (
            not self.user.GetWindowThreadProcessId(self.target, c.byref(pid))
            or not pid.value
        ):
            raise Changed()
        self.owner_pid = pid.value
        self.check()

    def app_name(self):
        from ctypes import wintypes as w

        lib = c.WinDLL("kernel32", use_last_error=True)
        lib.OpenProcess.restype = w.HANDLE
        lib.OpenProcess.argtypes = [w.DWORD, w.BOOL, w.DWORD]
        lib.QueryFullProcessImageNameW.argtypes = [
            w.HANDLE,
            w.DWORD,
            w.LPWSTR,
            c.POINTER(w.DWORD),
        ]
        lib.CloseHandle.argtypes = [w.HANDLE]
        handle = lib.OpenProcess(0x1000, False, self.owner_pid)
        if not handle:
            return ""
        try:
            length = w.DWORD(32768)
            name = c.create_unicode_buffer(length.value)
            if lib.QueryFullProcessImageNameW(handle, 0, name, c.byref(length)):
                return os.path.basename(name.value)
            return ""
        finally:
            lib.CloseHandle(handle)

    def focus(self):
        hwnd = self.user.GetForegroundWindow()
        pid = c.c_ulong()
        if (
            not hwnd
            or not self.user.GetWindowThreadProcessId(hwnd, c.byref(pid))
            or pid.value == os.getpid()
            or (self.owner_pid is not None and pid.value != self.owner_pid)
        ):
            return None
        if any(self.user.GetAsyncKeyState(k) & 0x8000 for k in (16, 17, 18, 91, 92)):
            return None
        return hwnd

    def send(self, events):
        self.check()
        if self.user.SendInput(
            len(events), (self.Input * len(events))(*events), c.sizeof(self.Input)
        ) != len(events):
            raise Changed()

    def buttons_down(self):
        return any(self.user.GetAsyncKeyState(k) & 0x8000 for k in (1, 2, 4, 5, 6))

    def mouse(self, delta, kind="click"):
        self.check_pointer()
        u = self.user
        if (
            not u.GetCursorPos(c.byref(self.pt))
            or u.GetAncestor(u.WindowFromPoint(self.pt), 2) != self.target
        ):
            raise Changed()
        events = []
        clicks = {"click": [2, 4], "double_click": [2, 4, 2, 4], "right_click": [8, 16]}
        for flag in [0x800] if delta else clicks[kind]:
            e = self.Input()
            e.data.mouse.flags = flag
            e.data.mouse.data = delta * 120
            events.append(e)
        self.check_pointer()
        self.send(events)

    def key(self, name):
        events = []
        for flag in (0, 2):
            e = self.Input()
            e.type = 1
            e.data.key.vk = NAV[name][0]
            e.data.key.flags = flag | (0 if name == "tab" else 1)
            events.append(e)
        self.send(events)

    def drag(self, end):
        from PySide6.QtWidgets import QApplication
        from ctypes.wintypes import POINT

        self.check()
        u = self.user
        if not u.GetCursorPos(c.byref(self.pt)):
            raise Changed()
        start = QCursor.pos()
        screen = QApplication.screenAt(start)
        if not screen or not screen.geometry().contains(end):
            raise Changed()
        x0, y0, w, h = [u.GetSystemMetrics(n) for n in (76, 77, 78, 79)]
        if min(w, h) < 1:
            raise Changed()
        scale = screen.devicePixelRatio()
        events = [self.Input()]
        events[0].data.mouse.flags = 2
        for i in range(17):
            x = self.pt.x + round((end.x() - start.x()) * scale * i / 16)
            y = self.pt.y + round((end.y() - start.y()) * scale * i / 16)
            if u.GetAncestor(u.WindowFromPoint(POINT(x, y)), 2) != self.target:
                raise Changed()
            e = self.Input()
            e.data.mouse.flags = 0xC001
            e.data.mouse.x = int((x - x0 + 0.5) * 65536 / w)
            e.data.mouse.y = int((y - y0 + 0.5) * 65536 / h)
            events.append(e)
        events.append(self.Input())
        events[-1].data.mouse.flags = 4
        self.check_pointer()
        if QCursor.pos() != start:
            raise Changed()
        self.send(events)

    def type_char(self, ch):
        raw = ch.encode("utf-16-le")
        events = []
        for i in range(0, len(raw), 2):
            for flag in (4, 6):
                e = self.Input()
                e.type = 1
                e.data.key.scan = int.from_bytes(raw[i : i + 2], "little")
                e.data.key.flags = flag
                events.append(e)
        self.send(events)


class X11(Device):
    def __init__(self):
        from Xlib import display, X
        from Xlib.ext import xtest

        self.d = display.Display()
        if not self.d.has_extension("XTEST"):
            raise OSError("XTEST unavailable")
        self.X = X
        self.send = lambda kind, code: xtest.fake_input(self.d, kind, code)
        self.root = self.d.screen().root

    def app_name(self):
        w = self.d.get_input_focus().focus
        for _ in range(32):
            if not getattr(w, "id", 0) or w.id == self.root.id:
                break
            info = w.get_wm_class()
            if info:
                return info[-1]
            w = w.query_tree().parent
        return ""

    def top(self, w):
        if not getattr(w, "id", 0) or w.id == self.root.id:
            return None
        for _ in range(32):
            parent = w.query_tree().parent
            if parent.id == self.root.id:
                return w.id
            w = parent
        return None

    def focus(self):
        state = self.root.query_pointer().mask
        if state & (
            self.X.ControlMask
            | self.X.Mod1Mask
            | self.X.Mod4Mask
            | self.X.ShiftMask
            | self.X.LockMask
        ):
            return None
        return self.top(self.d.get_input_focus().focus)

    def buttons_down(self):
        return self.root.query_pointer().mask & (
            self.X.Button1Mask | self.X.Button2Mask | self.X.Button3Mask
        )

    def mouse(self, delta, kind="click"):
        self.check_pointer()
        if getattr(self.root.query_pointer().child, "id", None) != self.target:
            raise Changed()
        button = 4 if delta > 0 else 5 if delta else 3 if kind == "right_click" else 1
        for index in range(abs(delta) or (2 if kind == "double_click" else 1)):
            if index and kind == "double_click":
                # Qt ignores a second press with the same X server timestamp.
                self.d.sync()
                time.sleep(0.06)
                try:
                    self.check_pointer()
                    if (
                        getattr(self.root.query_pointer().child, "id", None)
                        != self.target
                    ):
                        raise Changed()
                except Changed as err:
                    raise PartialClick() from err
            self.send(self.X.ButtonPress, button)
            self.send(self.X.ButtonRelease, button)
        self.d.sync()

    def key(self, name):
        from Xlib import XK

        self.check()
        code = self.d.keysym_to_keycode(XK.string_to_keysym(NAV[name][1]))
        if not code:
            raise Changed()
        self.send(self.X.KeyPress, code)
        self.send(self.X.KeyRelease, code)
        self.d.sync()

    def drag(self, end):
        from Xlib.ext import xtest
        from PySide6.QtWidgets import QApplication

        self.check()
        start = QCursor.pos()
        screen = QApplication.screenAt(start)
        pt = self.root.query_pointer()
        if (
            not screen
            or not screen.geometry().contains(end)
            or getattr(pt.child, "id", None) != self.target
        ):
            raise Changed()
        scale = screen.devicePixelRatio()
        points = [
            (
                pt.root_x + round((end.x() - start.x()) * scale * i / 16),
                pt.root_y + round((end.y() - start.y()) * scale * i / 16),
            )
            for i in range(1, 17)
        ]
        for x, y in points:
            if (
                getattr(self.root.translate_coords(self.root, x, y).child, "id", None)
                != self.target
            ):
                raise Changed()
        self.check_pointer()
        if QCursor.pos() != start:
            raise Changed()
        self.send(self.X.ButtonPress, 1)
        try:
            for x, y in points:
                xtest.fake_input(self.d, self.X.MotionNotify, x=x, y=y)
        finally:
            self.send(self.X.ButtonRelease, 1)
            self.d.sync()

    def code(self, ch):
        symbol = ord(ch) if ord(ch) < 256 else 0x1000000 | ord(ch)
        for code, index in self.d.keysym_to_keycodes(symbol):
            if index in (0, 1):
                return code, index
        raise ValueError("Character unavailable on this keyboard")

    def type_char(self, ch):
        self.check()
        code, shift = self.code(ch)
        if shift:
            self.send(self.X.KeyPress, self.d.keysym_to_keycode(0xFFE1))
        self.send(self.X.KeyPress, code)
        self.send(self.X.KeyRelease, code)
        if shift:
            self.send(self.X.KeyRelease, self.d.keysym_to_keycode(0xFFE1))
        self.d.sync()


class Mac(Device):
    class Point(c.Structure):
        _fields_ = [("x", c.c_double), ("y", c.c_double)]

    def __init__(self):
        import native

        lib = c.CDLL(
            "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices"
        )
        lib.AXIsProcessTrusted.restype = c.c_bool
        if not lib.AXIsProcessTrusted():
            raise PermissionError("accessibility")
        if not native.permission():
            raise PermissionError("screenRecording")
        self.lib = lib
        ptr = c.c_void_p
        lib.CGEventCreateMouseEvent.argtypes = [ptr, c.c_uint32, self.Point, c.c_uint32]
        lib.CGEventSetIntegerValueField.argtypes = [ptr, c.c_uint32, c.c_int64]
        lib.CGEventSetIntegerValueField.restype = None
        lib.CGEventCreateKeyboardEvent.argtypes = [ptr, c.c_uint16, c.c_bool]
        lib.CGEventCreateScrollWheelEvent.argtypes = [ptr, c.c_uint32, c.c_uint32]
        for fn in [
            lib.CGEventCreateMouseEvent,
            lib.CGEventCreateKeyboardEvent,
            lib.CGEventCreateScrollWheelEvent,
        ]:
            fn.restype = ptr
        lib.CGEventKeyboardSetUnicodeString.argtypes = [ptr, c.c_size_t, ptr]
        lib.AXUIElementCreateApplication.argtypes = [c.c_int]
        lib.AXUIElementCreateApplication.restype = ptr
        lib.AXUIElementSetMessagingTimeout.argtypes = [ptr, c.c_float]
        lib.AXUIElementCopyAttributeValue.argtypes = [ptr, ptr, c.POINTER(ptr)]
        lib.CFStringCreateWithCString.argtypes = [ptr, c.c_char_p, c.c_uint32]
        lib.CFStringCreateWithCString.restype = ptr
        lib.CFEqual.argtypes = [ptr, ptr]
        lib.CFEqual.restype = c.c_bool
        lib.AXUIElementCreateSystemWide.restype = ptr
        lib.AXUIElementCopyElementAtPosition.argtypes = [
            ptr,
            c.c_float,
            c.c_float,
            c.POINTER(ptr),
        ]
        lib.AXUIElementGetPid.argtypes = [ptr, c.POINTER(c.c_int)]
        lib.CGEventPost.argtypes = [c.c_uint32, ptr]
        lib.CFRelease.argtypes = [ptr]
        lib.CGEventSourceButtonState.argtypes = [c.c_int32, c.c_uint32]
        lib.CGEventSourceButtonState.restype = c.c_bool
        lib.CGEventSourceFlagsState.restype = c.c_uint64
        objc = c.CDLL("/usr/lib/libobjc.A.dylib")
        objc.objc_getClass.restype = ptr
        objc.sel_registerName.restype = ptr
        self.send = c.CFUNCTYPE(ptr, ptr, ptr)(("objc_msgSend", objc))
        self.pid = c.CFUNCTYPE(c.c_int, ptr, ptr)(("objc_msgSend", objc))
        self.sel = objc.sel_registerName
        self.ws = self.send(
            objc.objc_getClass(b"NSWorkspace"), self.sel(b"sharedWorkspace")
        )

    window = None

    def focused_window(self):
        application = self.lib.AXUIElementCreateApplication(self.target)
        if not application:
            raise Changed()
        key = None
        try:
            if self.lib.AXUIElementSetMessagingTimeout(application, 0.12):
                raise Changed()
            key = self.lib.CFStringCreateWithCString(None, b"AXFocusedWindow", 0x08000100)
            value = c.c_void_p()
            if not key or self.lib.AXUIElementCopyAttributeValue(application, key, c.byref(value)) or not value:
                raise Changed()
            return value
        finally:
            if key:
                self.lib.CFRelease(key)
            self.lib.CFRelease(application)

    def pin(self):
        self.close()
        super().pin()
        self.window = self.focused_window()

    def check(self):
        super().check()
        if not self.window:
            raise Changed()
        current = self.focused_window()
        try:
            if not self.lib.CFEqual(self.window, current):
                raise Changed()
        finally:
            self.lib.CFRelease(current)

    def close(self):
        if self.window:
            self.lib.CFRelease(self.window)
            self.window = None

    def app_name(self):
        front = self.send(self.ws, self.sel(b"frontmostApplication"))
        if self.pid(front, self.sel(b"processIdentifier")) != self.target:
            return ""
        name = self.send(front, self.sel(b"localizedName"))
        data = self.send(name, self.sel(b"UTF8String")) if name else None
        return c.string_at(data).decode("utf-8") if data else ""

    def focus(self):
        if self.lib.CGEventSourceFlagsState(0) & 0x1E0000:
            return None
        front = self.send(self.ws, self.sel(b"frontmostApplication"))
        pid = self.pid(front, self.sel(b"processIdentifier"))
        return pid if pid != os.getpid() else None

    def post(self, e, ch=None):
        if not e:
            raise Changed()
        try:
            if ch:
                buf = ch.encode("utf-16-le")
                self.lib.CGEventKeyboardSetUnicodeString(
                    e, len(buf) // 2, c.c_char_p(buf)
                )
            self.lib.CGEventPost(0, e)
        finally:
            self.lib.CFRelease(e)

    def hit(self, pt):
        root = self.lib.AXUIElementCreateSystemWide()
        if not root:
            raise Changed()
        element = c.c_void_p()
        pid = c.c_int()
        try:
            if (
                self.lib.AXUIElementCopyElementAtPosition(
                    root, pt.x(), pt.y(), c.byref(element)
                )
                or not element
                or self.lib.AXUIElementGetPid(element, c.byref(pid))
                or pid.value != self.target
            ):
                raise Changed()
        finally:
            if element:
                self.lib.CFRelease(element)
            self.lib.CFRelease(root)

    def key(self, name):
        self.check()
        for down in (True, False):
            self.post(self.lib.CGEventCreateKeyboardEvent(None, NAV[name][2], down))

    def drag(self, end):
        start = QCursor.pos()
        points = [start + (end - start) * (i / 16) for i in range(17)]
        for pt in points:
            self.hit(pt)
        self.check_pointer()
        if QCursor.pos() != start:
            raise Changed()

        def event(kind, pt):
            return self.lib.CGEventCreateMouseEvent(
                None, kind, self.Point(pt.x(), pt.y()), 0
            )

        self.post(event(1, start))
        try:
            for pt in points[1:]:
                self.post(event(6, pt))
        finally:
            self.post(event(2, end))

    def buttons_down(self):
        return any(self.lib.CGEventSourceButtonState(0, i) for i in range(5))

    def mouse(self, delta, kind="click"):
        self.check_pointer()
        pt = QCursor.pos()
        self.hit(pt)
        self.check_pointer()
        if delta:
            self.post(
                self.lib.CGEventCreateScrollWheelEvent(None, 1, 1, c.c_int(delta))
            )
        else:
            right = kind == "right_click"
            for count in range(1, 3 if kind == "double_click" else 2):
                if count > 1:
                    try:
                        self.check_pointer()
                        self.hit(pt)
                    except Changed as err:
                        raise PartialClick() from err
                for event in ((3, 4) if right else (1, 2)):
                    item = self.lib.CGEventCreateMouseEvent(
                        None, event, self.Point(pt.x(), pt.y()), int(right)
                    )
                    if not item:
                        raise Changed()
                    # kCGMouseEventClickState is shared by both halves of a click.
                    self.lib.CGEventSetIntegerValueField(item, 1, count)
                    self.post(item)

    def type_char(self, ch):
        self.check()
        for down in (True, False):
            self.post(self.lib.CGEventCreateKeyboardEvent(None, 0, down), ch)


def device():
    if sys.platform == "win32":
        return Windows()
    if sys.platform == "darwin":
        return Mac()
    if (
        sys.platform.startswith("linux")
        and os.environ.get("XDG_SESSION_TYPE") != "wayland"
        and not os.environ.get("WAYLAND_DISPLAY")
    ):
        return X11()
    if sys.platform.startswith("linux"):
        from PySide6.QtWidgets import QApplication
        from computer_wayland import Portal, Wayland

        screens = QApplication.screens()
        if (len(screens) != 1 or screens[0].devicePixelRatio() != 1
                or not QApplication.platformName().startswith("wayland")
                or not os.access("/usr/bin/gst-launch-1.0", os.X_OK)):
            raise PermissionError()
        size = screens[0].geometry()
        return Wayland(Portal((size.width(), size.height())))
    raise PermissionError()
