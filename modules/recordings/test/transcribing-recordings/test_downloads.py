"""Each download fetches what its item pins (cr-dt-011): a model at its revision, a file against its sha256,
an archive from its printed source by its byte count. Anything else is refused and leaves nothing at the model
path, not even a part file. Every byte here comes from a local fixture server on 127.0.0.1 serving tiny
synthetic files: never the network, never a real model. Standard library only, so a bare python3 runs it
(cr-dt-011-p-pin-refused.test.ts)."""
import hashlib
import http.server
import io
import json
import os
import pathlib
import sys
import tarfile
import tempfile
import threading
import unittest

SKILL = pathlib.Path(__file__).resolve().parents[2] / "skills" / "transcribing-recordings"
sys.path.insert(0, str(SKILL))
import downloads  # noqa: E402

D = downloads
REV = "a" * 40
OTHER = "b" * 40
FILES = {"config.json": b'{"synthetic": true}', "model.bin": b"synthetic weights " * 64}
TOTAL = sum(len(v) for v in FILES.values())


def sha(b):
    return hashlib.sha256(b).hexdigest()


def archive(name="sherpa-onnx-synthetic/model.onnx", payload=b"synthetic segmentation"):
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:bz2") as tf:
        info = tarfile.TarInfo(name)
        info.size = len(payload)
        tf.addfile(info, io.BytesIO(payload))
    return buf.getvalue()


SEG = archive()
EMB = b"synthetic embedding " * 32


class Fixture(http.server.BaseHTTPRequestHandler):
    """What the fixture serves, set per test: path -> (status, headers, body)."""
    routes = {}
    seen = []

    def do_GET(self):
        Fixture.seen.append((self.path, dict(self.headers)))
        status, headers, body = Fixture.routes.get(self.path, (404, {}, b"not found"))
        self.send_response(status)
        for k, v in headers.items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


class Server(unittest.TestCase):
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
        Fixture.routes, Fixture.seen = {}, []
        self.tmp = tempfile.mkdtemp(prefix="dtm-downloads-")

    def tree(self):
        out = []
        for d, _, fs in os.walk(self.tmp):
            out += [os.path.relpath(os.path.join(d, f), self.tmp) for f in fs]
        return sorted(out)


HF_PIN = {"source": "huggingface.co/synthetic-org/synthetic-model", "size": TOTAL, "revision": REV,
          "licence": "Apache-2.0", "files": sorted(FILES)}


class HfSnapshot(Server):
    def serve(self, commit, files=FILES, rev=REV):
        for name, body in files.items():
            # a large file answers as the source does: a redirect carrying the commit, then the bytes elsewhere
            if name == "model.bin":
                Fixture.routes[f"/synthetic-org/synthetic-model/resolve/{rev}/{name}"] = (
                    302, {"X-Repo-Commit": commit, "Location": f"/cdn/{name}"}, b"")
                Fixture.routes[f"/cdn/{name}"] = (200, {}, body)
            else:
                Fixture.routes[f"/synthetic-org/synthetic-model/resolve/{rev}/{name}"] = (
                    200, {"X-Repo-Commit": commit}, body)

    def test_the_pinned_revision_lands_in_the_hub_cache_layout(self):
        self.serve(REV)
        where = D.fetch_hf_snapshot(HF_PIN, self.tmp, endpoint=self.base)
        self.assertEqual(where, D.hf_snapshot_dir(self.tmp, HF_PIN))
        self.assertEqual(os.path.relpath(where, self.tmp),
                         os.path.join("models--synthetic-org--synthetic-model", "snapshots", REV))
        for name, body in FILES.items():
            with open(os.path.join(where, name), "rb") as f:
                self.assertEqual(f.read(), body)
        self.assertTrue(all(p.startswith(f"/synthetic-org/synthetic-model/resolve/{REV}/") or p.startswith("/cdn/")
                            for p, _ in Fixture.seen), "every file is asked for at the pinned revision")

    def test_another_commit_is_refused_and_leaves_nothing(self):
        self.serve(OTHER)
        with self.assertRaises(SystemExit) as cm:
            D.fetch_hf_snapshot(HF_PIN, self.tmp, endpoint=self.base)
        self.assertIn("revision", str(cm.exception))
        self.assertEqual(self.tree(), [], "a refused fetch leaves no file and no part folder")

    def test_a_response_that_names_no_commit_is_refused(self):
        self.serve(REV)
        Fixture.routes[f"/synthetic-org/synthetic-model/resolve/{REV}/config.json"] = (200, {}, FILES["config.json"])
        with self.assertRaises(SystemExit):
            D.fetch_hf_snapshot(HF_PIN, self.tmp, endpoint=self.base)
        self.assertEqual(self.tree(), [])

    def test_other_bytes_at_the_same_names_are_refused_by_their_size(self):
        self.serve(REV, files={**FILES, "model.bin": b"re-uploaded" * 3})
        with self.assertRaises(SystemExit) as cm:
            D.fetch_hf_snapshot(HF_PIN, self.tmp, endpoint=self.base)
        self.assertIn("bytes", str(cm.exception))
        self.assertEqual(self.tree(), [])

    def test_a_missing_file_is_refused(self):
        self.serve(REV, files={"config.json": FILES["config.json"]})
        with self.assertRaises(SystemExit):
            D.fetch_hf_snapshot(HF_PIN, self.tmp, endpoint=self.base)
        self.assertEqual(self.tree(), [])

    def test_a_model_already_at_another_revision_is_not_the_pinned_one(self):
        old = os.path.join(self.tmp, "models--synthetic-org--synthetic-model", "snapshots", OTHER)
        os.makedirs(old)
        open(os.path.join(old, "model.bin"), "wb").close()
        self.assertFalse(D.hf_ready(self.tmp, HF_PIN))
        self.serve(REV)
        D.fetch_hf_snapshot(HF_PIN, self.tmp, endpoint=self.base)
        self.assertTrue(D.hf_ready(self.tmp, HF_PIN))


EMB_PIN = {"source": "github.com/synthetic-org/synthetic-repo/releases/download/models/embedding+one.onnx",
           "size": len(EMB), "checksum": f"sha256:{sha(EMB)}", "licence": "Apache-2.0"}
SEG_PIN = {"source": "github.com/synthetic-org/synthetic-repo/releases/download/models/seg.tar.bz2",
           "size": len(SEG), "revision": "release models, by its byte count", "licence": "MIT"}
SEG_PATH = "/synthetic-org/synthetic-repo/releases/download/models/seg.tar.bz2"


class Checksummed(Server):
    def test_the_url_is_the_source_quoted(self):
        self.assertEqual(D.source_url(EMB_PIN, base=self.base),
                         f"{self.base}/synthetic-org/synthetic-repo/releases/download/models/embedding%2Bone.onnx")

    def test_a_file_at_its_checksum_lands_with_its_pin_beside_it(self):
        Fixture.routes["/synthetic-org/synthetic-repo/releases/download/models/embedding%2Bone.onnx"] = (200, {}, EMB)
        dst = os.path.join(self.tmp, "diarization", "embedding.onnx")
        D.fetch_pinned_file(EMB_PIN, dst, base=self.base)
        with open(dst, "rb") as f:
            self.assertEqual(f.read(), EMB)
        self.assertTrue(D.pin_matches(dst, EMB_PIN))
        self.assertFalse(D.pin_matches(dst, {**EMB_PIN, "checksum": "sha256:" + "0" * 64}),
                         "a file verified against another pin is not this pin's")

    def test_a_file_with_another_sha256_is_refused_and_leaves_nothing(self):
        other = b"re-uploaded embedding " * 29
        Fixture.routes["/synthetic-org/synthetic-repo/releases/download/models/embedding%2Bone.onnx"] = (
            200, {}, other[: len(EMB)].ljust(len(EMB), b"x"))
        dst = os.path.join(self.tmp, "diarization", "embedding.onnx")
        with self.assertRaises(SystemExit) as cm:
            D.fetch_pinned_file(EMB_PIN, dst, base=self.base)
        self.assertIn("sha256", str(cm.exception))
        self.assertEqual(self.tree(), [], "nothing at the model path, no part file, no pin file")

    def test_a_file_without_its_pin_beside_it_is_not_verified(self):
        dst = os.path.join(self.tmp, "embedding.onnx")
        with open(dst, "wb") as f:
            f.write(EMB)
        self.assertFalse(D.pin_matches(dst, EMB_PIN), "a file fetched before the pin proves nothing")


class SegmentationArchive(Server):
    def test_the_archive_is_fetched_from_its_source(self):
        Fixture.routes[SEG_PATH] = (200, {}, SEG)
        dst = os.path.join(self.tmp, "diarization", "segmentation.onnx")
        D.fetch_segmentation(SEG_PIN, dst, base=self.base)
        with open(dst, "rb") as f:
            self.assertEqual(f.read(), b"synthetic segmentation")
        self.assertTrue(D.pin_matches(dst, SEG_PIN))
        self.assertEqual([p for p, _ in Fixture.seen], [SEG_PATH], "one request, at the printed source's path")
        self.assertEqual(sorted(os.listdir(os.path.dirname(dst))), ["segmentation.onnx", "segmentation.onnx.pin"],
                         "the archive is gone once unpacked")

    def test_an_archive_the_source_does_not_serve_is_refused(self):
        dst = os.path.join(self.tmp, "diarization", "segmentation.onnx")
        with self.assertRaises(SystemExit):
            D.fetch_segmentation(SEG_PIN, dst, base=self.base)
        self.assertEqual(self.tree(), [])

    def test_an_archive_of_another_size_is_refused_and_leaves_nothing(self):
        Fixture.routes[SEG_PATH] = (200, {}, archive(payload=b"another model entirely, longer"))
        dst = os.path.join(self.tmp, "diarization", "segmentation.onnx")
        with self.assertRaises(SystemExit) as cm:
            D.fetch_segmentation(SEG_PIN, dst, base=self.base)
        self.assertIn("bytes", str(cm.exception))
        self.assertEqual(self.tree(), [])

    def test_an_archive_with_another_sha256_is_refused_once_one_is_pinned(self):
        Fixture.routes[SEG_PATH] = (200, {}, SEG)
        dst = os.path.join(self.tmp, "diarization", "segmentation.onnx")
        with self.assertRaises(SystemExit) as cm:
            D.fetch_segmentation({**SEG_PIN, "checksum": "sha256:" + "0" * 64}, dst, base=self.base)
        self.assertIn("sha256", str(cm.exception))
        self.assertEqual(self.tree(), [])


class Pins(unittest.TestCase):
    def test_the_pins_file_is_read_by_item_name(self):
        with tempfile.TemporaryDirectory() as d:
            f = os.path.join(d, "pins.json")
            with open(f, "w") as out:
                json.dump({"whisper-model": HF_PIN}, out)
            self.assertEqual(D.pin("whisper-model", D.load(f)), HF_PIN)
            with self.assertRaises(SystemExit):
                D.pin("no-such-item", D.load(f))

    def test_a_missing_pins_file_says_what_writes_it(self):
        with self.assertRaises(SystemExit) as cm:
            D.load(os.path.join(tempfile.gettempdir(), "no-such-dir-dtm", "pins.json"))
        self.assertIn("env-setup-items", str(cm.exception))

    def test_the_source_names_the_repository(self):
        self.assertEqual(D.hf_repo(HF_PIN), "synthetic-org/synthetic-model")
        with self.assertRaises(ValueError):
            D.hf_repo(EMB_PIN)
        self.assertEqual(D.checksum_hex(EMB_PIN), sha(EMB))
        self.assertIsNone(D.checksum_hex(SEG_PIN))


if __name__ == "__main__":
    unittest.main()
