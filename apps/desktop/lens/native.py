"""Native shortcut registration, modifier state and the selector IPC pipes."""

import ctypes as c
import os
import queue
import sys
import threading
import uuid
from PySide6.QtCore import QAbstractNativeEventFilter, QTimer, QObject, Signal
from PySide6.QtWidgets import QApplication


def permission():
    if sys.platform != "darwin":
        return True
    cg = c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    if not hasattr(cg, "CGPreflightScreenCaptureAccess"):
        return True
    return bool(
        cg.CGPreflightScreenCaptureAccess() or cg.CGRequestScreenCaptureAccess()
    )


def emit_selection(data):
    if sys.stdout is not None:
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()
        return
    if sys.platform != "win32":
        while data:
            count = os.write(1, data)
            if count <= 0:
                raise OSError("Pipe closed")
            data = data[count:]
        return
    # A windowed Windows build has no sys.stdout, even when the host supplied a pipe.
    k = c.WinDLL("kernel32", use_last_error=True)
    k.GetStdHandle.restype = c.c_void_p
    handle = c.c_void_p(k.GetStdHandle(-11))
    if k.GetFileType(handle) != 3:
        raise OSError("Expected a pipe")
    count = c.c_ulong()
    if not k.WriteFile(
        handle, data, len(data), c.byref(count), None
    ) or count.value != len(data):
        raise OSError("Pipe closed")


def _command_lines(chunks):
    """Frame bounded UTF-8 commands from arbitrary pipe chunks."""
    pending = b""
    for chunk in chunks:
        pending += chunk
        if len(pending) > 4096 and b"\n" not in pending:
            raise OSError("Command too long")
        while b"\n" in pending:
            line, pending = pending.split(b"\n", 1)
            if len(line) > 4096:
                raise OSError("Command too long")
            yield line.rstrip(b"\r").decode("utf-8", "strict")
    if pending:
        if len(pending) > 4096:
            raise OSError("Command too long")
        yield pending.rstrip(b"\r").decode("utf-8", "strict")


def _pipe_chunks():
    if sys.platform != "win32":
        while True:
            chunk = os.read(0, 512)
            if not chunk:
                return
            yield chunk
        return
    # A PyInstaller --windowed process sets sys.stdin to None, but an inherited
    # standard-input pipe remains available through the Win32 process handle.
    kernel = c.WinDLL("kernel32", use_last_error=True)
    kernel.GetStdHandle.restype = c.c_void_p
    handle = c.c_void_p(kernel.GetStdHandle(-10))
    if not handle.value or kernel.GetFileType(handle) != 3:
        return
    while True:
        data = c.create_string_buffer(512)
        count = c.c_ulong()
        if not kernel.ReadFile(handle, data, len(data), c.byref(count), None):
            if c.get_last_error() == 109:  # ERROR_BROKEN_PIPE: clean parent EOF.
                return
            raise c.WinError(c.get_last_error())
        if not count.value:
            return
        yield data.raw[: count.value]


def command_lines():
    if sys.stdin is not None:
        for line in sys.stdin:
            yield line.rstrip("\r\n")
        return
    yield from _command_lines(_pipe_chunks())


def point_state():
    """Read only the point gesture's modifiers (and Escape), never character keys."""
    if sys.platform == "win32":
        user = c.WinDLL("user32", use_last_error=True)
        down = lambda key: bool(user.GetAsyncKeyState(key) & 0x8000)
        control = down(0x11)
        system = down(0x5B) or down(0x5C)
        if down(0x1B):
            return "escape"
        if down(0x10) or down(0x12):
            return "invalid"
        return "held" if control and system else "partial" if control or system else "off"
    if sys.platform == "darwin":
        cg = c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
        cg.CGEventSourceFlagsState.restype = c.c_uint64
        flags = cg.CGEventSourceFlagsState(1)
        control, option = bool(flags & (1 << 18)), bool(flags & (1 << 19))
        if hasattr(cg, "CGEventSourceKeyState") and cg.CGEventSourceKeyState(1, 53):
            return "escape"
        if flags & ((1 << 17) | (1 << 20)):
            return "invalid"
        return "held" if control and option else "partial" if control or option else "off"
    return "unsupported"


def mouse_buttons():
    """Read global mouse-button state even when another application has focus."""
    if sys.platform == "win32":
        user = c.WinDLL("user32", use_last_error=True)
        return any(bool(user.GetAsyncKeyState(key) & 0x8000) for key in (0x01, 0x02, 0x04))
    if sys.platform == "darwin":
        cg = c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
        if not hasattr(cg, "CGEventSourceButtonState"):
            return False
        cg.CGEventSourceButtonState.restype = c.c_bool
        return any(bool(cg.CGEventSourceButtonState(1, button)) for button in (0, 1, 2))
    return False


class _GUID(c.Structure):
    _fields_ = [
        ("data1", c.c_uint32),
        ("data2", c.c_uint16),
        ("data3", c.c_uint16),
        ("data4", c.c_ubyte * 8),
    ]


def _guid(value):
    return _GUID.from_buffer_copy(uuid.UUID(value).bytes_le)


def _uia_call(pointer, index, result, arguments, *values):
    table = c.cast(pointer, c.POINTER(c.POINTER(c.c_void_p))).contents
    method = c.WINFUNCTYPE(result, c.c_void_p, *arguments)(table[index])
    return method(pointer, *values)


def _release(pointer):
    if pointer:
        _uia_call(pointer, 2, c.c_ulong, (),)


def safe_preview(control_type, password, name):
    """Allow a short local label only for non-edit, non-password controls."""
    if password or control_type in (50004, 50030):  # Edit and Document.
        return None
    clean = " ".join(str(name or "").split())
    if not clean:
        return None
    return clean[:63] + ("…" if len(clean) > 63 else "")


def _uia_info(x, y, on_bounds=None):
    """Read geometry and a guarded local label; never reads values or text patterns."""
    from ctypes.wintypes import POINT, RECT

    ole32 = c.OleDLL("ole32")
    automation, element = c.c_void_p(), c.c_void_p()
    initialized = ole32.CoInitializeEx(None, 2)
    uninitialize = initialized in (0, 1)
    if initialized < 0 and initialized != -2147417850:  # RPC_E_CHANGED_MODE is usable.
        return None
    try:
        clsid = _guid("ff48dba4-60ef-4201-aa87-54103eef594e")
        iid = _guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee")
        if ole32.CoCreateInstance(c.byref(clsid), None, 1, c.byref(iid), c.byref(automation)) < 0:
            return None
        if _uia_call(
            automation,
            7,  # IUIAutomation::ElementFromPoint
            c.c_long,
            (POINT, c.POINTER(c.c_void_p)),
            POINT(round(x), round(y)),
            c.byref(element),
        ) < 0 or not element.value:
            return None
        bounds = RECT()
        if _uia_call(
            element,
            43,  # IUIAutomationElement::CurrentBoundingRectangle
            c.c_long,
            (c.POINTER(RECT),),
            c.byref(bounds),
        ) < 0:
            return None
        width, height = bounds.right - bounds.left, bounds.bottom - bounds.top
        if width < 1 or height < 1:
            return None
        result = {"bounds": (bounds.left, bounds.top, width, height), "name": None}
        if on_bounds is None:
            return result
        # Publish geometry first, then read the label from this exact COM object.
        # A second hit test could see the newly displayed badge or a different app.
        on_bounds(dict(result, source=source_app(x, y)))
        control, password = c.c_int(), c.c_int()
        if _uia_call(element, 21, c.c_long, (c.POINTER(c.c_int),), c.byref(control)) < 0:
            return result
        if _uia_call(element, 35, c.c_long, (c.POINTER(c.c_int),), c.byref(password)) < 0:
            password.value = 1
        name = None
        if not password.value and control.value not in (50004, 50030):
            text = c.c_void_p()
            if _uia_call(element, 23, c.c_long, (c.POINTER(c.c_void_p),), c.byref(text)) >= 0 and text.value:
                oleaut = c.OleDLL("oleaut32")
                oleaut.SysStringLen.argtypes = [c.c_void_p]
                oleaut.SysStringLen.restype = c.c_uint
                oleaut.SysFreeString.argtypes = [c.c_void_p]
                oleaut.SysFreeString.restype = None
                try:
                    length = min(oleaut.SysStringLen(text), 256)
                    name = c.wstring_at(text, length)
                finally:
                    oleaut.SysFreeString(text)
        result["name"] = safe_preview(control.value, bool(password.value), name)
        return result
    finally:
        _release(element)
        _release(automation)
        if uninitialize:
            ole32.CoUninitialize()


def _accessibility_info(x, y):
    if sys.platform == "darwin":
        import mac_ax
        return mac_ax.lookup(x, y)
    return _uia_info(x, y)


_UIA = threading.Lock()


def _element_info_now(x, y, on_bounds):
    """One worker-owned accessibility read; callers must never run this on the UI thread."""
    if sys.platform not in ("win32", "darwin") or not _UIA.acquire(blocking=False):
        return None
    try:
        if sys.platform == "darwin":
            import mac_ax
            return mac_ax.lookup(x, y, on_bounds)
        return _uia_info(x, y, on_bounds)
    finally:
        _UIA.release()


def element_info(x, y, timeout=0.12):
    """Return bounded accessibility hover metadata within a strict caller-visible deadline."""
    if sys.platform not in ("win32", "darwin") or not _UIA.acquire(blocking=False):
        return None
    answer = queue.Queue(maxsize=1)

    def read():
        try:
            answer.put(_accessibility_info(x, y))
        except Exception:
            answer.put(None)
        finally:
            _UIA.release()

    threading.Thread(target=read, daemon=True).start()
    try:
        return answer.get(timeout=max(0, min(float(timeout), 0.25)))
    except queue.Empty:
        return None


def element_bounds(x, y, timeout=0.12):
    info = element_info(x, y, timeout)
    return info["bounds"] if info else None


def source_app(x, y):
    """Best-effort executable name on Windows; never reads a window title."""
    if sys.platform != "win32":
        return None
    try:
        user = c.WinDLL("user32", use_last_error=True)
        kernel = c.WinDLL("kernel32", use_last_error=True)
        from ctypes.wintypes import POINT
        user.WindowFromPoint.argtypes = [POINT]
        user.WindowFromPoint.restype = c.c_void_p
        kernel.OpenProcess.restype = c.c_void_p
        user.GetWindowThreadProcessId.argtypes = [c.c_void_p, c.POINTER(c.c_ulong)]
        kernel.QueryFullProcessImageNameW.argtypes = [
            c.c_void_p,
            c.c_ulong,
            c.c_wchar_p,
            c.POINTER(c.c_ulong),
        ]
        kernel.CloseHandle.argtypes = [c.c_void_p]
        pid = c.c_ulong()
        user.GetWindowThreadProcessId(user.WindowFromPoint(POINT(x, y)), c.byref(pid))
        process = kernel.OpenProcess(0x1000, False, pid.value)
        if not process:
            return None
        try:
            size = c.c_ulong(1024)
            path = c.create_unicode_buffer(size.value)
            if not kernel.QueryFullProcessImageNameW(process, 0, path, c.byref(size)):
                return None
            return os.path.splitext(os.path.basename(path.value))[0][:80] or None
        finally:
            kernel.CloseHandle(process)
    except Exception:
        return None


class Windows(QAbstractNativeEventFilter):
    def __init__(self, callback, alt):
        super().__init__()
        self.callback = callback
        self.id = 0x4C50 + int(alt)
        self.user = c.WinDLL("user32", use_last_error=True)
        if not self.user.RegisterHotKey(
            None, self.id, 0x4005, ord("O" if alt else "L")
        ):
            raise c.WinError(c.get_last_error())
        QApplication.instance().installNativeEventFilter(self)

    def nativeEventFilter(self, kind, ptr):
        from ctypes.wintypes import MSG

        msg = MSG.from_address(int(ptr))
        if msg.message == 0x312 and msg.wParam == self.id:
            QTimer.singleShot(0, self.callback)
            return True, 0
        return False, 0

    def close(self):
        QApplication.instance().removeNativeEventFilter(self)
        self.user.UnregisterHotKey(None, self.id)


class Mac:
    def __init__(self, callback, alt):
        class Pair(c.Structure):
            _fields_ = [("a", c.c_uint32), ("b", c.c_uint32)]

        ref = c.c_void_p
        self.lib = lib = c.CDLL("/System/Library/Frameworks/Carbon.framework/Carbon")
        lib.GetApplicationEventTarget.restype = ref
        target = ref(lib.GetApplicationEventTarget())
        self.key, self.handler = ref(), ref()
        code = Pair(0x4F524254, 1)
        if lib.RegisterEventHotKey(
            37 if alt else 49,
            0xA00 if alt else 0x800,
            code,
            target,
            0,
            c.byref(self.key),
        ):
            raise OSError("Unavailable")

        @c.CFUNCTYPE(c.c_int32, ref, ref, ref)
        def on_key(_, event, __):
            current = Pair()
            if lib.GetEventParameter(
                ref(event), 0x2D2D2D2D, 0x686B6964, None, 8, None, c.byref(current)
            ) or (current.a, current.b) != (code.a, code.b):
                return -9874
            QTimer.singleShot(0, callback)
            return 0

        self.fn = on_key
        if lib.InstallEventHandler(
            target,
            self.fn,
            1,
            c.byref(Pair(0x6B657962, 5)),
            None,
            c.byref(self.handler),
        ):
            lib.UnregisterEventHotKey(self.key)
            raise OSError("Unavailable")

    def close(self):
        self.lib.RemoveEventHandler(self.handler)
        self.lib.UnregisterEventHotKey(self.key)


class X11:
    def __init__(self, callback, alt):
        from Xlib import display, X, XK

        self.d = display.Display()
        root = self.d.screen().root
        errors = []
        for extra in (0, X.LockMask, X.Mod2Mask, X.LockMask | X.Mod2Mask):
            root.grab_key(
                self.d.keysym_to_keycode(XK.string_to_keysym("o" if alt else "l")),
                X.Mod1Mask | X.ShiftMask | extra,
                False,
                X.GrabModeAsync,
                X.GrabModeAsync,
                onerror=lambda e, r: errors.append(e) or True,
            )
        self.d.sync()
        if errors:
            self.d.close()
            raise OSError("Unavailable")

        def poll():
            while self.d.pending_events():
                if self.d.next_event().type == X.KeyPress:
                    callback()

        self.timer = QTimer()
        self.timer.timeout.connect(poll)
        self.timer.start(75)

    def close(self):
        self.timer.stop()
        self.d.close()


def register(activate, alt=False):
    if sys.platform == "win32":
        return Windows(activate, alt)
    if sys.platform == "darwin":
        return Mac(activate, alt)
    if (
        QApplication.platformName() == "xcb"
        and os.environ.get("XDG_SESSION_TYPE") != "wayland"
    ):
        return X11(activate, alt)
    raise OSError("Use the button or tray")


class Portal(QObject):
    """Request a compositor-selected screenshot through xdg-desktop-portal."""

    result = Signal(str)

    def start(self):
        import threading
        import asyncio

        def run():
            try:
                path = asyncio.run(self.request())
            except Exception:
                path = "error"
            self.result.emit(path)

        threading.Thread(target=run, daemon=True).start()

    async def request(self):
        import asyncio
        import uuid
        from dbus_next.aio import MessageBus
        from dbus_next import Variant

        bus = await MessageBus().connect()
        try:
            name = "org.freedesktop.portal.Desktop"
            root = "/org/freedesktop/portal/desktop"
            token = "orbit" + uuid.uuid4().hex
            path = (
                root + "/request/" + bus.unique_name[1:].replace(".", "_") + "/" + token
            )
            future = asyncio.get_running_loop().create_future()

            def receive(msg):
                if (
                    msg.path == path
                    and msg.interface == "org.freedesktop.portal.Request"
                    and (msg.member == "Response" and not future.done())
                ):
                    status, fields = msg.body
                    future.set_result(
                        fields["uri"].value
                        if status == 0
                        else ""
                        if status == 1
                        else "error"
                    )

            from dbus_next import Message

            bus.add_message_handler(receive)
            await bus.call(
                Message(
                    destination="org.freedesktop.DBus",
                    path="/org/freedesktop/DBus",
                    interface="org.freedesktop.DBus",
                    member="AddMatch",
                    signature="s",
                    body=[
                        f"type='signal',sender='{name}',path='{path}',member='Response'"
                    ],
                )
            )
            obj = bus.get_proxy_object(name, root, await bus.introspect(name, root))
            shot = obj.get_interface("org.freedesktop.portal.Screenshot")
            if (
                await shot.call_screenshot(
                    "",
                    {
                        "interactive": Variant("b", True),
                        "handle_token": Variant("s", token),
                    },
                )
                != path
            ):
                raise OSError("Portal did not honor request handle")
            return await asyncio.wait_for(future, 120)
        finally:
            bus.disconnect()
