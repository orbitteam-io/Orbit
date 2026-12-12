"""Drive the actual USB relay against a simulated serial controller. Never open a physical port."""
from contextlib import nullcontext
import json
import queue
import time
import base64
from unittest.mock import patch

from connect import encode
import usb_test


class EchoFinished(Exception):
    pass


class Board:
    def __init__(self):
        self.responses = queue.Queue()
        self.responses.put(b"ORBIT-CHARM-183 SETUP\n")
        self.agent = None
        self.code_shown = False
        self.events = []
        self.audio = 0
        self.deadline = time.monotonic() + 40

    def readline(self, n):
        return self.responses.get(timeout=4)

    @property
    def in_waiting(self):
        return 64

    def read(self, n):
        if time.monotonic() > self.deadline:
            raise TimeoutError("Relay did not complete")
        try:
            return self.responses.get(timeout=0.15)
        except queue.Empty:
            return b""

    def write(self, data):
        if data == b"P\n":
            return len(data)
        if data.startswith(b"{"):
            assert json.loads(data) == {"transport": "usb"}
            self.responses.put(b"ORBIT-CHARM-183 USB\n")
        elif data.startswith(b"B"):
            sound = base64.b64decode(data[1:])
            assert 0 < len(sound) <= 1920 and len(sound) % 2 == 0
            self.audio += len(sound)
        else:
            frame = json.loads(base64.b64decode(data[1:]))
            tag = frame["type"]
            self.events.append(tag)
            if tag == "pair":
                self.code_shown = len(frame["code"]) == 6
            elif tag == "agent" and frame["orbi"] == "argo":
                self.agent = frame["id"]
            elif tag == "ready":
                assert self.code_shown and self.agent
                self.responses.put(encode(json.dumps({"type": "begin", "codec": "opus", "agent": self.agent})))
                for _ in range(50):
                    self.responses.put(encode(bytes([248, 255, 254])))
                self.responses.put(encode('{"type":"finish"}'))
            elif tag == "done":
                assert frame["sound"] and 47000 < self.audio <= 48000
                assert self.events[-3:] == ["stored", "reply", "done"]
                raise EchoFinished
        return len(data)


board = Board()
with patch.object(usb_test, "open_board", return_value=nullcontext(board)):
    try:
        usb_test.run("SIMULATED")
    except* EchoFinished:
        print("Simulated USB passed", board.events, board.audio)
