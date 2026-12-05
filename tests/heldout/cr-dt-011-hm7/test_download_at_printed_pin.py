"""HELD-OUT (cr-dt-011, rnd/tests dreamteamer-module-recordings/cr-dt-011-h7-download-at-printed-pin).

Each per-file download (the CPU model, the segmentation archive, the embedding file, the GPU weights) runs with the
pin its item prints (pins.json, the one source the items and the actions read) against a local fixture server on
127.0.0.1 that serves bytes at another revision, size or sha256: each is refused naming what it pinned and what it
got, and leaves nothing at the model path, not even a part file. With matching fixture bytes (synthetic pins of the
same shape, since no fixture can match a real model's sha256), each succeeds. Never the network, never a real model.
Written by the test stage from the record's steps and expected; the builder never read it."""
import hashlib
import http.server
import io
import os
import pathlib
import sys
import tarfile
import tempfile
import threading
import unittest

SKILL = pathlib.Path(__file__).resolve().parents[3] / "modules" / "recordings" / "skills" / "transcribing-recordings"
sys.path.insert(0, str(SKILL))
import downloads  # noqa: E402
import engines  # noqa: E402

PINS = downloads.load(str(SKILL.parents[1] / "dist" / "skills" / "transcribing-recordings" / "pins.json"))


class Fixture(http.server.BaseHTTPRequestHandler):
    routes = {}

    def do_GET(self):
        status, headers, body = Fixture.routes.get(self.path, (404, {}, b"not found"))
        self.send_response(status)
        for k, v in headers.items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def path_of(url):
    return "/" + url.split("/", 3)[3]


class AtThePrintedPin(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self):
        Fixture.routes = {}
        self.tmp = tempfile.mkdtemp(prefix="dtm-hm7-")

    def files(self):
        return sorted(os.path.relpath(os.path.join(d, f), self.tmp) for d, _, fs in os.walk(self.tmp) for f in fs)

    def refused(self, fn, *names):
        with self.assertRaises(SystemExit) as cm:
            fn()
        said = str(cm.exception)
        for n in names:
            self.assertIn(str(n), said)
        self.assertEqual(self.files(), [], f"something was left at the model path: {self.files()}")
        return said

    # ── the real pins, other bytes ───────────────────────────────────────────────────────────────
    def test_cpu_model_at_another_revision_is_refused(self):
        p = PINS["whisper-model"]
        other = "c" * 40
        for name in p["files"]:
            Fixture.routes[path_of(downloads.hf_file_url(p, name, self.base))] = (200, {"X-Repo-Commit": other}, b"x")
        self.refused(lambda: downloads.fetch_hf_snapshot(p, self.tmp, self.base), p["revision"], other)

    def test_segmentation_archive_of_another_size_is_refused(self):
        p = PINS["diarization-segmentation"]
        Fixture.routes[path_of(downloads.source_url(p, self.base))] = (200, {}, b"not the archive")
        dst = os.path.join(self.tmp, "models", "diarization", "segmentation.onnx")
        self.refused(lambda: downloads.fetch_segmentation(p, dst, self.base), p["size"], len(b"not the archive"))

    def test_embedding_with_another_sha256_is_refused(self):
        p = PINS["diarization-embedding"]
        body = b"\0" * p["size"]  # the pinned byte count, other bytes: only the sha256 can tell
        Fixture.routes[path_of(downloads.source_url(p, self.base))] = (200, {}, body)
        dst = os.path.join(self.tmp, "models", "diarization", "embedding.onnx")
        self.refused(lambda: downloads.fetch_pinned_file(p, dst, self.base), downloads.checksum_hex(p),
                     hashlib.sha256(body).hexdigest())

    def test_gpu_weights_with_other_bytes_are_refused(self):
        p = PINS["transcription-gpu-weights"]
        Fixture.routes[path_of(engines.ggml_url(p, self.base))] = (200, {}, b"not the weights")
        with self.assertRaises(SystemExit) as cm:
            engines.download_gpu_weights(self.tmp, p, self.base)
        said = str(cm.exception)
        self.assertTrue(str(p["size"]) in said or downloads.checksum_hex(p) in said, said)
        self.assertEqual(self.files(), [], f"something was left at the model path: {self.files()}")

    # ── matching bytes, synthetic pins of the same shape ─────────────────────────────────────────
    def test_matching_bytes_succeed(self):
        rev = "a" * 40
        files = {"config.json": b"{}", "model.bin": b"synthetic weights " * 8}
        hf = {"source": "huggingface.co/synthetic-org/synthetic-model", "revision": rev,
              "size": sum(map(len, files.values())), "files": sorted(files), "licence": "MIT"}
        for name, body in files.items():
            Fixture.routes[path_of(downloads.hf_file_url(hf, name, self.base))] = (200, {"X-Repo-Commit": rev}, body)
        snap = downloads.fetch_hf_snapshot(hf, os.path.join(self.tmp, "ct2"), self.base)
        self.assertTrue(os.path.isfile(os.path.join(snap, "model.bin")))

        emb = b"synthetic embedding " * 16
        ep = {"source": "github.com/synthetic/releases/download/x/emb.onnx", "size": len(emb),
              "checksum": "sha256:" + hashlib.sha256(emb).hexdigest(), "licence": "MIT"}
        Fixture.routes[path_of(downloads.source_url(ep, self.base))] = (200, {}, emb)
        dst = os.path.join(self.tmp, "dia", "embedding.onnx")
        downloads.fetch_pinned_file(ep, dst, self.base)
        self.assertTrue(downloads.pin_matches(dst, ep))

        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:bz2") as tf:
            payload = b"synthetic segmentation"
            info = tarfile.TarInfo("synthetic/model.onnx")
            info.size = len(payload)
            tf.addfile(info, io.BytesIO(payload))
        arc = buf.getvalue()
        sp = {"source": "github.com/synthetic/releases/download/x/seg.tar.bz2", "size": len(arc),
              "revision": "release x, checked by its byte count", "licence": "MIT"}
        Fixture.routes[path_of(downloads.source_url(sp, self.base))] = (200, {}, arc)
        seg = os.path.join(self.tmp, "dia", "segmentation.onnx")
        downloads.fetch_segmentation(sp, seg, self.base)
        self.assertTrue(downloads.pin_matches(seg, sp))

        w = b"synthetic ggml " * 8
        gp = {"source": "huggingface.co/synthetic-org/synthetic-ggml", "revision": rev, "size": len(w),
              "checksum": "sha256:" + hashlib.sha256(w).hexdigest(), "files": ["ggml-model.bin"], "licence": "MIT"}
        Fixture.routes[path_of(engines.ggml_url(gp, self.base))] = (200, {}, w)
        engines.download_gpu_weights(os.path.join(self.tmp, "models"), gp, self.base)
        self.assertTrue(os.path.isfile(engines.ggml_path(os.path.join(self.tmp, "models"))))


if __name__ == "__main__":
    unittest.main(verbosity=2)
