"""Each model download fetches exactly what its env-setup-item pins, and nothing else lands at a model path.

The item is the one source of a download's facts (cr-dt-011, ESI D11): the package's build writes them into
`pins.json` beside this file, keyed by item name, and nothing here holds a source, revision or checksum of
its own. Three ways a pin is held:

  revision   a Hugging Face repository at one commit: each file asked for at `/resolve/<commit>/`, and a
             response that names another commit (`X-Repo-Commit`) refused
  checksum   `sha256:<hex>`: the bytes hashed as they arrive and refused on a mismatch
  asset id   a GitHub release asset by its id (`release asset <id>`): a re-upload gets a new id, so the old
             one answers 404 rather than other bytes

Every fetch writes beside its target first (`<file>.part`, `<folder>.part`), checks the byte count against
the item's `size`, and only then moves the result into place, so a refusal or a dropped connection leaves
nothing at the model path. A verified single file gets `<file>.pin` beside it, holding the pin it was checked
against; the setup unit reads a file as the pinned one only beside a matching pin file.

Standard library only, so its cases run under a bare python3 (test_downloads.py) without the venv.
"""
import hashlib
import json
import os
import re
import shutil
import sys
import tarfile
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
PINS_FILE = os.path.join(HERE, "pins.json")
HF_ENDPOINT = "https://huggingface.co"
GITHUB_API = "https://api.github.com"
_CHUNK = 1 << 20


def load(path=None):
    """Every pin, by item name."""
    path = path or PINS_FILE
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        raise SystemExit(f"✖ {path} is missing: the package's build writes it from its env-setup-items; "
                         "reinstall @dreamteamer/recordings")


def pin(name, pins=None):
    pins = load() if pins is None else pins
    if name not in pins:
        raise SystemExit(f"✖ no download pin named {name} (pins: {', '.join(sorted(pins))})")
    return pins[name]


def identity(p):
    """What a fetched file was verified against: its checksum, else its revision."""
    return p.get("checksum") or p.get("revision")


def checksum_hex(p):
    c = p.get("checksum")
    if not c:
        return None
    if not str(c).startswith("sha256:"):
        raise ValueError(f"a checksum is sha256:<hex>, got {c}")
    return str(c)[len("sha256:"):]


def hf_repo(p):
    """`huggingface.co/<owner>/<repo>` → `<owner>/<repo>`."""
    m = re.fullmatch(r"huggingface\.co/([^/]+/[^/]+)", str(p.get("source", "")))
    if not m:
        raise ValueError(f"not a Hugging Face repository: {p.get('source')}")
    return m.group(1)


def hf_snapshot_dir(root, p):
    """Where the hub cache keeps a repository at one revision — the layout faster-whisper's own download made, so
    a model fetched before the pin, at the pinned commit, is the pinned model."""
    return os.path.join(root, "models--" + hf_repo(p).replace("/", "--"), "snapshots", p["revision"])


def hf_ready(root, p):
    """The pinned revision's weights are on disk (a hub link into blobs/ followed; a dangling one is not)."""
    return os.path.isfile(os.path.join(hf_snapshot_dir(root, p), "model.bin"))


def hf_file_url(p, name, endpoint=HF_ENDPOINT):
    return f"{endpoint}/{hf_repo(p)}/resolve/{p['revision']}/{urllib.parse.quote(name)}"


def source_url(p, base="https://"):
    """A file named by its source: `<host>/<path>` with the path quoted."""
    host, _, rest = str(p["source"]).partition("/")
    if base == "https://":
        return f"https://{host}/{urllib.parse.quote(rest)}"
    # a fixture server stands for the host
    return f"{base}/{urllib.parse.quote(rest)}"


def asset_url(p, api=GITHUB_API):
    """A GitHub release asset by the id its revision names."""
    m = re.fullmatch(r"github\.com/([^/]+/[^/]+)/releases/download/.+", str(p.get("source", "")))
    rid = re.fullmatch(r"release asset (\d+)", str(p.get("revision", "")))
    if not (m and rid):
        raise ValueError(f"not a release asset pinned by id: {p.get('source')} at {p.get('revision')}")
    return f"{api}/repos/{m.group(1)}/releases/assets/{rid.group(1)}"


class _Commits(urllib.request.HTTPRedirectHandler):
    """Remembers the commit each response of a redirect chain names: the source answers a large file with a
    redirect that carries the commit and the bytes come from elsewhere."""

    def __init__(self):
        self.commits = []

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        c = headers.get("X-Repo-Commit")
        if c:
            self.commits.append(c)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _fetch(url, dst, headers=None):
    """Stream `url` to `dst`; returns (bytes, sha256 hex, commits named on the way). Removes `dst` on any failure."""
    commits = _Commits()
    opener = urllib.request.build_opener(commits)
    req = urllib.request.Request(url, headers=headers or {})
    h, got = hashlib.sha256(), 0
    # the source only: the destination lies under TRANSCRIPTION_HOME, and no item value is printed (ESI)
    print(f"  downloading {url}", file=sys.stderr)
    try:
        with opener.open(req) as r, open(dst, "wb") as f:
            c = r.headers.get("X-Repo-Commit")
            if c:
                commits.commits.append(c)
            while True:
                chunk = r.read(_CHUNK)
                if not chunk:
                    break
                f.write(chunk)
                h.update(chunk)
                got += len(chunk)
    except BaseException as e:
        if os.path.exists(dst):
            os.remove(dst)
        if isinstance(e, urllib.error.HTTPError):
            raise SystemExit(f"✖ {url}: the source answered {e.code} — nothing was put in place")
        raise
    return got, h.hexdigest(), commits.commits


def _refuse(where, message):
    for p in where:
        if os.path.isdir(p):
            shutil.rmtree(p, ignore_errors=True)
        elif os.path.exists(p):
            os.remove(p)
    raise SystemExit(f"✖ {message} — nothing was put in place")


def write_pin(dst, p):
    with open(dst + ".pin", "w", encoding="utf-8") as f:
        f.write(identity(p))


def pin_matches(dst, p):
    try:
        with open(dst + ".pin", encoding="utf-8") as f:
            return os.path.isfile(dst) and f.read().strip() == identity(p)
    except OSError:
        return False


def fetch_hf_snapshot(p, root, endpoint=HF_ENDPOINT):
    """Every file the pin lists, at its revision, into the hub cache's layout. Returns the snapshot folder."""
    dest = hf_snapshot_dir(root, p)
    if hf_ready(root, p):
        return dest
    part = dest + ".part"
    shutil.rmtree(part, ignore_errors=True)
    os.makedirs(part)
    total = 0
    for name in p["files"]:
        url = hf_file_url(p, name, endpoint)
        try:
            got, _, commits = _fetch(url, os.path.join(part, name))
        except BaseException:
            # a file the source does not serve, a dropped connection, a ^C: the part folder goes with it
            shutil.rmtree(part, ignore_errors=True)
            raise
        if not commits or any(c != p["revision"] for c in commits):
            _refuse([part], f"{url}: the source served revision {commits[0] if commits else '(none named)'}, "
                            f"not the pinned {p['revision']}")
        total += got
    if total != p["size"]:
        _refuse([part], f"{hf_repo(p)}@{p['revision'][:8]}: got {total} bytes, the item pins {p['size']}")
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    shutil.rmtree(dest, ignore_errors=True)  # a folder left without its weights by an interrupted older download
    os.replace(part, dest)
    return dest


def fetch_pinned_file(p, dst, base="https://", headers=None, url=None):
    """One file at its checksum (and byte count), with its pin file beside it."""
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    url = url or source_url(p, base)
    part = dst + ".part"
    got, digest, _ = _fetch(url, part, headers)
    want = checksum_hex(p)
    if got != p["size"]:
        _refuse([part], f"{url}: got {got} bytes, the item pins {p['size']}")
    if want and digest != want:
        _refuse([part], f"{url}: sha256 {digest}, the item pins {want}")
    os.replace(part, dst)
    write_pin(dst, p)
    return dst


def fetch_segmentation(p, dst, api=GITHUB_API):
    """The segmentation archive by its asset id and byte count, unpacked to `dst` (its model.onnx)."""
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    archive = dst + ".tar.bz2.part"
    url = asset_url(p, api)
    got, digest, _ = _fetch(url, archive, {"Accept": "application/octet-stream"})
    if got != p["size"]:
        _refuse([archive], f"{url}: got {got} bytes, the item pins {p['size']}")
    want = checksum_hex(p)
    if want and digest != want:
        _refuse([archive], f"{url}: sha256 {digest}, the item pins {want}")
    part = dst + ".part"
    try:
        with tarfile.open(archive, "r:bz2") as tf:
            member = next((m for m in tf.getmembers() if m.isfile() and m.name.endswith("model.onnx")), None)
            if member is None:
                _refuse([archive], f"{url}: the archive holds no model.onnx")
            with tf.extractfile(member) as src, open(part, "wb") as out:
                shutil.copyfileobj(src, out)
    except tarfile.TarError as e:
        _refuse([archive, part], f"{url}: not a readable archive ({e})")
    finally:
        if os.path.exists(archive):
            os.remove(archive)
    os.replace(part, dst)
    write_pin(dst, p)
    return dst
