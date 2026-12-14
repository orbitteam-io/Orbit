"""System shortcuts register a single combination. Never monitor arbitrary keys."""

import ctypes as c
import os
import sys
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
