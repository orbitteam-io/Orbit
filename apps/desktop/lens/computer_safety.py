"""Local identity hints and input contracts for Orbit Desktop."""

from hashlib import sha256
from html.parser import HTMLParser
from pathlib import PurePath

# Render only our own display strings, even for printable window titles.
_PRODUCTS = {
    "Edge": ("msedge", "microsoft edge"),
    "Chrome": ("google chrome", "google-chrome", "chrome"),
    "Safari": ("safari",),
    "Firefox": ("firefox", "mozilla firefox"),
    "Chromium": ("chromium",),
    "Brave": ("brave", "brave browser", "brave-browser"),
    "Arc": ("arc",),
    "Opera": ("opera",),
    "Vivaldi": ("vivaldi",),
    "Word": ("winword", "microsoft word"),
    "Excel": ("excel", "microsoft excel"),
    "Outlook": ("outlook", "microsoft outlook"),
    "LibreOffice": ("soffice", "soffice.bin", "libreoffice"),
    "Notepad": ("notepad",),
    "TextEdit": ("textedit",),
    "Slack": ("slack",),
    "Teams": ("ms-teams", "microsoft teams"),
    "Calculator": ("calculator", "calculatorapp", "gnome-calculator"),
}
_LABELS = {key: label for label, keys in _PRODUCTS.items() for key in keys}


def clean_app_name(value):
    if not isinstance(value, str):
        return ""
    key = value.casefold()
    if PurePath(key).suffix in (".exe", ".app"):
        key = key.rsplit(".", 1)[0]
    return _LABELS.get(key, "")


class _PlainEntry(HTMLParser):
    """Reject command markup anywhere, including paired and nested tags."""

    def __init__(self):
        super().__init__()
        self.invalid = False
        self.depth = 0

    def inspect_tag(self, tag, delta):
        if tag == "text":
            self.depth += delta
            self.invalid |= self.depth < 0
        elif ":" in tag or tag.startswith(("tool", "function", "invoke", "parameter")):
            self.invalid = True

    def handle_starttag(self, tag, attrs):
        self.inspect_tag(tag, 1)

    def handle_endtag(self, tag):
        self.inspect_tag(tag, -1)


def leaked_tool_tag(text):
    parser = _PlainEntry()
    try:
        parser.feed(text)
        parser.close()
    except (AssertionError, ValueError):
        return True
    return parser.invalid or parser.depth != 0


class InputHistory:
    """Keep only local digests for this session's bounded set of targets."""

    def __init__(self):
        self.entries = []
        self.in_flight = False

    @staticmethod
    def fingerprint(frame, area):
        tile = frame.copy(area)
        return sha256(tile.constBits()).digest()

    def record(self, frame, area, point, kind):
        self.in_flight = True
        self.entries.append((point, kind, area, self.fingerprint(frame, area)))

    def repeated(self, frame, point, kind):
        for center, operation, area, digest in self.entries:
            offset = point - center
            if offset.x() ** 2 + offset.y() ** 2 > 64:
                continue
            if operation == kind == "type" or self.fingerprint(frame, area) == digest:
                return True
        return False
