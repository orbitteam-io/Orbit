"""Read only the accessibility object under an explicit Point gesture on macOS."""

import ctypes as c
import math
import os
from contextlib import contextmanager
from functools import lru_cache

_REF = c.c_void_p
_UTF8 = 0x08000100
# AXValueType.cgPoint and .cgSize
_POINT, _SIZE = 1, 2
_LABEL_ROLES = frozenset((
    "AXButton", "AXMenuItem", "AXMenuButton", "AXRadioButton", "AXCheckBox",
    "AXLink", "AXStaticText", "AXHeading", "AXTab", "AXRow", "AXCell",
    "AXImage", "AXGroup", "AXListItem", "AXDisclosureTriangle", "AXPopUpButton",
))


class Pair(c.Structure):
    _fields_ = [("x", c.c_double), ("y", c.c_double)]


def _bind(lib, name, result, *args):
    fn = getattr(lib, name)
    fn.restype, fn.argtypes = result, args
    return fn


class Accessibility:
    def __init__(self):
        ax = c.CDLL("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices")
        cf = c.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
        self.trusted = _bind(ax, "AXIsProcessTrusted", c.c_bool)
        self.system = _bind(ax, "AXUIElementCreateSystemWide", _REF)
        self.application = _bind(ax, "AXUIElementCreateApplication", _REF, c.c_int)
        self.hit = _bind(ax, "AXUIElementCopyElementAtPosition", c.c_int, _REF, c.c_float, c.c_float, c.POINTER(_REF))
        self.timeout = _bind(ax, "AXUIElementSetMessagingTimeout", c.c_int, _REF, c.c_float)
        self.pid = _bind(ax, "AXUIElementGetPid", c.c_int, _REF, c.POINTER(c.c_int))
        self.attr = _bind(ax, "AXUIElementCopyAttributeValue", c.c_int, _REF, _REF, c.POINTER(_REF))
        self.value_type = _bind(ax, "AXValueGetTypeID", c.c_ulong)
        self.decode = _bind(ax, "AXValueGetValue", c.c_bool, _REF, c.c_int, _REF)
        self.release = _bind(cf, "CFRelease", None, _REF)
        self.type_id = _bind(cf, "CFGetTypeID", c.c_ulong, _REF)
        self.string_type = _bind(cf, "CFStringGetTypeID", c.c_ulong)
        self.key = _bind(cf, "CFStringCreateWithCString", _REF, _REF, c.c_char_p, c.c_uint32)
        self.copy_text = _bind(cf, "CFStringGetCString", c.c_bool, _REF, c.c_char_p, c.c_long, c.c_uint32)

    @contextmanager
    def attribute(self, element, key):
        name = self.key(None, key, _UTF8)
        value = _REF()
        try:
            if not name or self.attr(element, name, c.byref(value)):
                yield None
            else:
                yield value.value
        finally:
            if value.value:
                self.release(value)
            if name:
                self.release(name)

    def text(self, element, key):
        with self.attribute(element, key) as value:
            if value and self.type_id(value) == self.string_type():
                buf = c.create_string_buffer(1024)
                if self.copy_text(value, buf, len(buf), _UTF8):
                    return " ".join(buf.value.decode("utf8", "replace").split())
        return ""

    def pair(self, element, key, kind):
        with self.attribute(element, key) as value:
            out = Pair()
            if value and self.type_id(value) == self.value_type() and self.decode(value, kind, c.byref(out)):
                if math.isfinite(out.x) and math.isfinite(out.y):
                    return out.x, out.y
        return None

    def lookup(self, x, y, on_bounds=None):
        if not self.trusted():
            return None
        root, item, app = self.system(), _REF(), None
        if not root:
            return None
        try:
            self.timeout(root, 0.12)
            if self.hit(root, x, y, c.byref(item)) or not item.value:
                return None
            self.timeout(item, 0.12)
            pid = c.c_int()
            if self.pid(item, c.byref(pid)) or pid.value <= 0 or pid.value == os.getpid():
                return None
            result = describe(self, item, x, y, on_bounds)
            if result:
                app = self.application(pid.value)
                if app:
                    self.timeout(app, 0.12)
                    title = self.text(app, b"AXTitle")
                    result["source"] = title.encode("utf8")[:80].decode("utf8", "ignore") or None
            return result
        finally:
            for ref in (app, item.value, root):
                if ref:
                    self.release(ref)


def describe(api, item, x, y, on_bounds=None):
    pos = api.pair(item, b"AXPosition", _POINT)
    size = api.pair(item, b"AXSize", _SIZE)
    if not pos or not size:
        return None
    left, top = pos
    width, height = size
    if not (6 <= width <= 16384 and 6 <= height <= 16384 and left <= x < left + width and top <= y < top + height):
        return None
    role = api.text(item, b"AXRole")
    if role in ("AXWindow", "AXApplication", "AXWebArea", "AXScrollArea", "AXDocument", "AXSheet"):
        return None
    if on_bounds:
        on_bounds({"bounds": (left, top, width, height), "name": None})
    label = None
    if role in _LABEL_ROLES and "secure" not in api.text(item, b"AXSubrole").lower():
        # Do not query AXValue, selected text, document content or ancestor windows.
        title = api.text(item, b"AXTitle") or api.text(item, b"AXDescription")
        if title:
            label = title if len(title) <= 64 else title[:63] + "…"
    return {"bounds": (left, top, width, height), "name": label}


@lru_cache(maxsize=1)
def framework():
    return Accessibility()


def trusted():
    try:
        return bool(framework().trusted())
    except (OSError, AttributeError):
        return False


def lookup(x, y, on_bounds=None):
    return framework().lookup(x, y, on_bounds)
