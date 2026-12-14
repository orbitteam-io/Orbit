"""Local point targeting. No OCR, clipboard access, network, or persistence."""

from collections import Counter

from PySide6.QtCore import QBuffer, QIODevice, QPoint, QRect, QSize, Qt
from PySide6.QtGui import QImage


def between(x, a, b):
    return max(a, min(x, b))


def anchor(target, size, area):
    x = between(target.left(), area.left(), area.right() - size.width() + 1)
    y = target.bottom() + 10
    if y + size.height() > area.bottom():
        y = target.top() - size.height() - 10
        if y < area.top():
            y = area.top()
            x = between(
                target.right() + 10
                if target.center().x() < area.center().x()
                else target.left() - size.width() - 10,
                area.left(),
                area.right() - size.width() + 1,
            )
    return QPoint(x, y)


class Snapshot:
    def __init__(self, image, size):
        if image.isNull() or size.isEmpty():
            raise ValueError("Empty capture")
        self.image = image
        self.bounds = QRect(QPoint(), size)
        self.sx, self.sy = image.width() / size.width(), image.height() / size.height()
        image.setDevicePixelRatio(1)
        # A small RGB grid makes pointer motion independent of the capture backend.
        self.grid = image.scaled(
            max(1, size.width() // 3),
            max(1, size.height() // 3),
            Qt.IgnoreAspectRatio,
            Qt.SmoothTransformation,
        ).convertToFormat(QImage.Format_RGB32)
        self.w, self.h = self.grid.width(), self.grid.height()
        self.data = self.grid.constBits()

    def pixel(self, x, y):
        i = 4 * (self.w * y + x)
        return self.data[i], self.data[i + 1], self.data[i + 2]

    def block(self, x, y, color):
        # A cell can contain several dark lines of type. Find the first entire
        # strip without its fill colour instead of stopping at an individual glyph.
        data, width = self.data, self.w
        blue, green, red = color

        def matches(i, j):
            idx = (width * j + i) * 4
            return (
                abs(data[idx] - blue) <= 5
                and abs(data[idx + 1] - green) <= 5
                and abs(data[idx + 2] - red) <= 5
            )

        def scan(start, stop, step, edge):
            for current in range(start, stop, step):
                if edge(current):
                    return current
            return None

        xs = sorted(
            range(max(0, x - 28), min(self.w, x + 29)), key=lambda i: abs(i - x)
        )

        def empty_row(j):
            count = 0
            for i in xs:
                if matches(i, j):
                    count += 1
                    if count >= 3:
                        return False
            return True

        top = scan(y - 1, max(-1, y - 95), -1, empty_row)
        if top is None:
            return None
        bottom = scan(y + 1, min(self.h, y + 95), 1, empty_row)
        if bottom is None or not 6 <= bottom - top <= 94:
            return None
        ys = range(top + 1, bottom, max(1, (bottom - top) // 18))

        def empty_col(i):
            return not any(matches(i, j) for j in ys)

        left = scan(x - 1, max(-1, x - 240), -1, empty_col)
        if left is None:
            return None
        right = scan(x + 1, min(self.w, x + 240), 1, empty_col)
        if right is None or not 12 <= right - left <= 240:
            return None
        # A solid rectangle must remain supported near all four margins.
        xx = range(left + 1, right, max(1, (right - left) // 25))
        for j in (top + 1, bottom - 1):
            if sum(matches(i, j) for i in xx) < len(xx) * 0.6:
                return None
        for i in (left + 1, right - 1):
            if sum(matches(i, j) for j in ys) < len(ys) * 0.6:
                return None
        return QRect(
            3 * (left + 1),
            3 * (top + 1),
            3 * (right - left - 1),
            3 * (bottom - top - 1),
        ).intersected(self.bounds)

    def point(self, pos):
        x, y = (
            between(pos.x() // 3, 0, self.w - 1),
            between(pos.y() // 3, 0, self.h - 1),
        )
        colors = [
            self.pixel(i, j)
            for i in range(max(0, x - 3), min(self.w, x + 4))
            for j in range(max(0, y - 4), min(self.h, y + 5))
        ]
        bg, count = Counter(colors).most_common(1)[0]
        if count >= 6:
            block = self.block(x, y, bg)
            if block is not None:
                return block
        else:
            bg = tuple(sorted(channel)[len(colors) // 2] for channel in zip(*colors))

        def ink(i, j):
            b, g, r = self.pixel(i, j)
            return max(abs(b - bg[0]), abs(g - bg[1]), abs(r - bg[2])) >= 13

        # Seek continuous edges on both axes (sheet grids, pills and calendar blocks).
        def scan(a, n, step, across, at):
            for i in range(a + step, between(a + step * n, -1, at), step):
                if sum(across(i)) >= 6:
                    return i
            return None

        def col(i):
            return (ink(i, j) for j in range(max(0, y - 4), min(self.h, y + 5)))

        def row(j):
            return (ink(i, j) for i in range(max(0, x - 4), min(self.w, x + 5)))

        left, r = scan(x, 220, -1, col, self.w), scan(x, 220, 1, col, self.w)
        t, b = scan(y, 90, -1, row, self.h), scan(y, 90, 1, row, self.h)
        if None not in (left, r, t, b) and 13 < r - left < 300 and 5 < b - t < 100:
            return QRect(
                3 * left, 3 * t, 3 * (r - left + 1), 3 * (b - t + 1)
            ).intersected(self.bounds)

        # On a borderless surface, find a run of text around the pointer.
        def span(start, step):
            gap = 0
            last = start
            for i in range(start, between(start + step * 145, -1, self.w), step):
                count = sum(
                    1 for j in range(max(0, y - 4), min(self.h, y + 5)) if ink(i, j)
                )
                if 0 < count < 9:
                    last, gap = i, 0
                else:
                    gap += 1
                    if gap >= 10:
                        break
            return last

        a, z = span(x, -1), span(x, 1)
        if z - a < 10:
            a, z = x - 32, x + 32
        return QRect(3 * a - 8, 3 * y - 20, 3 * (z - a) + 18, 42).intersected(
            self.bounds
        )

    def crop(self, rect):
        rect = rect.intersected(self.bounds)
        if min(rect.width(), rect.height()) < 6:
            raise ValueError("Select a larger area")
        physical = QRect(
            round(rect.left() * self.sx),
            round(rect.top() * self.sy),
            round(rect.width() * self.sx),
            round(rect.height() * self.sy),
        )
        crop = self.image.copy(physical)
        while True:
            w, h = crop.width(), crop.height()
            if w < 6 or h < 6:
                raise ValueError("Select a smaller area")
            if max(w, h) <= 2400 and w * h <= 3000000:
                buf = QBuffer()
                buf.open(QIODevice.WriteOnly)
                if not crop.save(buf, "PNG"):
                    raise ValueError("PNG")
                if buf.size() <= 3000000:
                    return crop, bytes(buf.data().toBase64()).decode("ascii")
            crop = crop.scaled(
                QSize(int(w * 0.8), int(h * 0.8)),
                Qt.KeepAspectRatio,
                Qt.SmoothTransformation,
            )
