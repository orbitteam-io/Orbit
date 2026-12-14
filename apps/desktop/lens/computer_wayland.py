"""Single-monitor, manual-review Wayland pilot using XDG desktop portals."""

import asyncio
import os
import subprocess
import threading
import unicodedata
import uuid

from PySide6.QtGui import QImage
from computer_input import Device, Changed


def monitor(devices, streams, dimensions):
    if devices != 3 or len(streams) != 1:
        raise PermissionError()
    node, props = streams[0]
    size = props.get("logical_size", props.get("size", ()))
    if props.get("source_type") != 1 or tuple(size) != dimensions:
        raise PermissionError()
    return node


def keysym(ch):
    if len(ch) != 1 or not ch.isprintable() or unicodedata.category(ch).startswith("C"):
        raise ValueError()
    return ord(ch) if ord(ch) <= 255 else 0x01000000 | ord(ch)


class Wayland(Device):
    def __init__(self, portal):
        self.portal = portal
        self.area = None
        self.expected = None

    def focus(self):
        if self.portal.closed.is_set():
            raise Changed()
        return self.portal.focus(getattr(self, "target", None))

    def app_label(self):
        return ""

    def close(self):
        self.portal.close()

    def point(self, position):
        self.check()
        if not self.area or not self.area.contains(position):
            raise Changed()
        self.portal.move(position.x(), position.y())
        self.expected = position

    def check_pointer(self):
        self.check()
        if self.expected is None or not self.area.contains(self.expected):
            raise Changed()

    def mouse(self, delta, kind="click"):
        self.check_pointer()
        if delta:
            self.portal.scroll(-delta)
            return
        for _ in range(2 if kind == "double_click" else 1):
            self.check_pointer()
            self.portal.button(273 if kind == "right_click" else 272)

    def drag(self, end):
        self.check_pointer()
        if not self.area.contains(end):
            raise Changed()
        start = self.expected
        self.portal.hold(True)
        try:
            for i in range(1, 17):
                self.point(start + (end - start) * (i / 16))
        finally:
            self.portal.hold(False)

    def key(self, name):
        nav = {"tab": 0xff09, "left": 0xff51, "up": 0xff52, "right": 0xff53,
               "down": 0xff54, "pageup": 0xff55, "pagedown": 0xff56}
        if name not in nav:
            raise ValueError()
        self.check()
        self.portal.press(nav[name])

    def code(self, ch):
        return keysym(ch)

    def type_char(self, ch):
        self.check_pointer()
        self.portal.press(keysym(ch))


DESKTOP = "org.freedesktop.portal.Desktop"
ROOT = "/org/freedesktop/portal/desktop"
PREFIX = "org.freedesktop.portal."
REMOTE = PREFIX + "RemoteDesktop"
CAST = PREFIX + "ScreenCast"
SHORTCUTS = PREFIX + "GlobalShortcuts"
ACCESSIBLE = "org.a11y.atspi.Accessible"


class Portal:
    """All D-Bus I/O runs on one loop. Revocation invalidates queued input."""

    def __init__(self, size):
        self.size = size
        self.closed = threading.Event()
        self.loop = asyncio.new_event_loop()
        self.worker = threading.Thread(target=self.loop.run_forever, daemon=True)
        self.worker.start()
        self.pending = {}
        self.sessions = []
        self.bus = self.access = None
        try:
            self.call(self.connect(), 150)
        except Exception:
            self.close()
            raise

    def call(self, operation, timeout=1):
        future = asyncio.run_coroutine_threadsafe(operation, self.loop)
        try:
            return future.result(timeout)
        except Exception:
            future.cancel()
            self.closed.set()
            raise Changed() from None

    async def rpc(self, bus, destination, path, interface, member, signature="", body=None):
        from dbus_next import Message, MessageType
        reply = await bus.call(Message(destination=destination, path=path, interface=interface,
                                       member=member, signature=signature, body=body or []))
        if not reply or reply.message_type != MessageType.METHOD_RETURN:
            raise PermissionError()
        return reply

    def signal(self, msg):
        from dbus_next import MessageType
        if msg.message_type != MessageType.SIGNAL or msg.sender != self.owner:
            return
        if msg.interface == PREFIX + "Request" and msg.member == "Response":
            future = self.pending.get(msg.path)
            if future and not future.done():
                future.set_result(msg.body)
        elif msg.interface == PREFIX + "Session" and msg.member == "Closed" and msg.path in self.sessions:
            self.closed.set()
        elif msg.interface == SHORTCUTS and msg.member in ("Activated", "ShortcutsChanged"):
            if msg.body[0] in self.sessions:
                self.closed.set()

    async def request(self, interface, method, signature="", args=(), opts=None):
        from dbus_next import Variant
        token = "orbit" + uuid.uuid4().hex
        path = ROOT + "/request/" + self.bus.unique_name[1:].replace(".", "_") + "/" + token
        future = self.loop.create_future()
        self.pending[path] = future
        try:
            options = dict(opts or {}, handle_token=Variant("s", token))
            reply = await self.rpc(self.bus, self.owner, ROOT, interface, method,
                                   signature + "a{sv}", [*args, options])
            if reply.body != [path]:
                raise PermissionError()
            status, values = await future
            if status or self.closed.is_set():
                raise PermissionError()
            return {k: v.value for k, v in values.items()}
        finally:
            self.pending.pop(path, None)

    async def session(self, interface):
        from dbus_next import Variant
        options = {"session_handle_token": Variant("s", "orbit" + uuid.uuid4().hex)}
        info = await self.request(interface, "CreateSession", opts=options)
        path = info["session_handle"]
        self.sessions.append(path)
        return path

    async def connect(self):
        from dbus_next.aio import MessageBus
        from dbus_next import Variant as V
        self.bus = await MessageBus(negotiate_unix_fd=True).connect()
        dbus = "org.freedesktop.DBus"
        async def daemon(method, arg):
            return await self.rpc(self.bus, dbus, "/org/freedesktop/DBus", dbus, method, "s", [arg])

        # Activate the portal before binding all requests to its unique owner.
        await self.rpc(self.bus, DESKTOP, ROOT, "org.freedesktop.DBus.Peer", "Ping")
        self.owner = (await daemon("GetNameOwner", DESKTOP)).body[0]
        self.bus.add_message_handler(self.signal)
        await daemon("AddMatch", "type='signal',sender='" + self.owner + "'")
        address = await self.rpc(self.bus, "org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus", "GetAddress")
        self.access = await MessageBus(bus_address=address.body[0]).connect()
        shortcuts = await self.session(SHORTCUTS)
        stop = ["orbit-stop", {"description": V("s", "Stop Orbit Computer Use"),
                                "preferred_trigger": V("s", "CTRL+SHIFT+F8")}]
        bound = await self.request(SHORTCUTS, "BindShortcuts", "oa(sa{sv})s", [shortcuts, [stop], ""])
        choices = dict(bound["shortcuts"])
        self.trigger = choices["orbit-stop"]["trigger_description"].value
        if not self.trigger:
            raise PermissionError()
        self.remote = await self.session(REMOTE)
        await self.request(REMOTE, "SelectDevices", "o", [self.remote], {"types": V("u", 3)})
        await self.request(CAST, "SelectSources", "o", [self.remote],
                           {"types": V("u", 1), "multiple": V("b", False), "cursor_mode": V("u", 1)})
        info = await self.request(REMOTE, "Start", "os", [self.remote, ""])
        streams = [(node, {k: v.value for k, v in props.items()}) for node, props in info["streams"]]
        self.node = monitor(info["devices"], streams, self.size)

    async def active(self, ref):
        reply = await self.rpc(self.access, *ref, ACCESSIBLE, "GetState")
        # ATSPI_STATE_ACTIVE is bit 1. Read state only, never accessible names or text.
        return bool(reply.body[0][0] & 2)

    async def find_window(self):
        async def children(ref):
            reply = await self.rpc(self.access, *ref, ACCESSIBLE, "GetChildren")
            return reply.body[0]
        apps = await children(("org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root"))
        windows = await asyncio.gather(*(children(a) for a in apps), return_exceptions=True)
        refs = [tuple(ref) for group in windows if isinstance(group, list) for ref in group]
        states = await asyncio.gather(*(self.active(ref) for ref in refs), return_exceptions=True)
        found = [ref for ref, state in zip(refs, states) if state is True]
        if len(found) != 1:
            raise Changed()
        return found[0]

    def focus(self, target):
        if not target:
            return self.call(self.find_window(), 2)
        return target if self.call(self.active(target)) else None

    async def notify(self, member, signature, *values):
        if self.closed.is_set():
            raise Changed()
        await self.rpc(self.bus, self.owner, ROOT, REMOTE, "Notify" + member,
                       "oa{sv}" + signature, [self.remote, {}, *values])

    def move(self, x, y):
        self.call(self.notify("PointerMotionAbsolute", "udd", self.node, float(x), float(y)))

    def scroll(self, steps):
        self.call(self.notify("PointerAxisDiscrete", "ui", 0, steps))

    def hold(self, down):
        self.call(self.notify("PointerButton", "iu", 272, int(down)))

    async def pulse(self, event, code):
        await self.notify(event, "iu", code, 1)
        await self.notify(event, "iu", code, 0)

    def button(self, code):
        self.call(self.pulse("PointerButton", code))

    def press(self, code):
        self.call(self.pulse("KeyboardKeysym", code))

    async def open_stream(self):
        if self.closed.is_set():
            raise Changed()
        reply = await self.rpc(self.bus, self.owner, ROOT, CAST, "OpenPipeWireRemote",
                               "oa{sv}", [self.remote, {}])
        return reply.unix_fds[reply.body[0]]

    def capture(self, area):
        fd = self.call(self.open_stream())
        try:
            env = {key: os.environ[key] for key in ("XDG_RUNTIME_DIR", "HOME", "LANG") if key in os.environ}
            result = subprocess.run([
                "/usr/bin/gst-launch-1.0", "-q", "pipewiresrc", "fd=" + str(fd),
                "path=" + str(self.node), "num-buffers=1", "!", "videoconvert",
                "!", "video/x-raw,format=RGB", "!", "pngenc", "!", "fdsink", "fd=1",
            ], pass_fds=(fd,), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL, check=True, timeout=3, env=env)
        finally:
            os.close(fd)
        frame = QImage.fromData(result.stdout, "PNG")
        if (frame.width(), frame.height()) != self.size or not frame.rect().contains(area) or self.closed.is_set():
            raise Changed()
        return frame.copy(area)

    async def disconnect(self):
        try:
            for path in reversed(self.sessions):
                try:
                    await asyncio.wait_for(self.rpc(self.bus, self.owner, path, PREFIX + "Session", "Close"), .25)
                except Exception:
                    pass
        finally:
            for bus in (self.access, self.bus):
                if bus:
                    bus.disconnect()

    def close(self):
        self.closed.set()
        if not self.worker.is_alive():
            return
        try:
            self.call(self.disconnect(), 1)
        except Changed:
            pass
        self.loop.call_soon_threadsafe(self.loop.stop)
        self.worker.join(1)
