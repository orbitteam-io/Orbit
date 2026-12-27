"""Offline regression tests for the pinned font downloader."""

import hashlib
import pickle
import unittest
from io import BytesIO
from unittest.mock import call, patch
from urllib.error import HTTPError

import build


class DownloadTest(unittest.TestCase):
    def setUp(self):
        self.entry = {"source": "google", "dir": "qa", "commit": "test", "id": "demo",
                      "sha256": {"font.ttf": hashlib.sha256(b"font").hexdigest()}}
        self.url = build.url_of(self.entry, "font.ttf")
        self.open = self.enterContext(patch("urllib.request.urlopen"))
        self.sleep = self.enterContext(patch("time.sleep"))

    def errors(self, *codes):
        return [HTTPError(self.url, code, "error", {}, BytesIO(b"error")) for code in codes]

    def test_recovers_and_checks_the_source(self):
        errors = self.errors(503, 502, 504)
        self.open.side_effect = [*errors, BytesIO(b"font")]
        self.assertEqual(build.checked(self.entry, "font.ttf"), b"font")
        self.assertEqual(self.open.call_args_list, [call(self.url, timeout=120)] * 4)
        self.assertEqual(self.sleep.call_args_list, [call(1), call(2), call(4)])
        self.assertTrue(all(e.closed for e in errors))

    def test_exhausted_error_can_cross_a_process_boundary(self):
        self.open.side_effect = self.errors(503, 503, 503, 503)
        with self.assertRaisesRegex(RuntimeError, "HTTP 503 after 4") as failure:
            build.checked(self.entry, "font.ttf")
        self.assertEqual(self.open.call_count, 4)
        self.assertEqual(self.sleep.call_count, 3)
        self.assertTrue(pickle.dumps(failure.exception))

    def test_permanent_failure_is_immediate(self):
        self.open.side_effect = self.errors(404)
        with self.assertRaisesRegex(RuntimeError, "HTTP 404 after 1"):
            build.checked(self.entry, "font.ttf")
        self.sleep.assert_not_called()

    def test_wrong_content_still_fails_after_recovery(self):
        self.open.side_effect = [*self.errors(503), BytesIO(b"changed")]
        with self.assertRaisesRegex(SystemExit, "SHA-256"):
            build.checked(self.entry, "font.ttf")
        self.assertEqual(self.open.call_count, 2)


if __name__ == "__main__":
    unittest.main()
