import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ui"))
import server  # noqa: E402


def _touch(path: Path, mtime: float) -> None:
    os.utime(path, (mtime, mtime))


def _make_stems(vdir: Path, mtime: float) -> None:
    stems_dir = vdir / "studio-stems"
    stems_dir.mkdir(exist_ok=True)
    for stem_id, _ in server.STEM_ORDER:
        p = stems_dir / f"{stem_id}.wav"
        p.write_bytes(b"wav")
        _touch(p, mtime)


def main() -> None:
    handler = server.StudioHandler.__new__(server.StudioHandler)

    # Case 1: Generated session + metadata edit bumps session.json mtime only
    with tempfile.TemporaryDirectory() as tmp:
        vdir = Path(tmp)
        npz = vdir / "compute-x.npz"
        npz.write_bytes(b"npz")
        _touch(npz, 1000.0)
        sess = vdir / "session.json"
        sess.write_text(json.dumps({"updated": 1000.5}), encoding="utf-8")
        _touch(sess, 2000.0)
        _make_stems(vdir, 1500.0)

        assert server._audio_stamp(vdir) == 1000.5
        assert len(handler._cached_stems(vdir)) == len(server.STEM_ORDER)

    # Case 2: Uploaded session without .npy/.npz + metadata edit
    with tempfile.TemporaryDirectory() as tmp:
        vdir = Path(tmp)
        sess = vdir / "session.json"
        sess.write_text(json.dumps({"updated": 1000.5}), encoding="utf-8")
        _touch(sess, 2000.0)
        _make_stems(vdir, 1500.0)

        assert server._audio_stamp(vdir) == 1000.5
        assert len(handler._cached_stems(vdir)) == len(server.STEM_ORDER)

    # Case 3a: Audio regenerated via newer .npz invalidates older stems
    with tempfile.TemporaryDirectory() as tmp:
        vdir = Path(tmp)
        npz = vdir / "compute-x.npz"
        npz.write_bytes(b"npz")
        _touch(npz, 2500.0)
        sess = vdir / "session.json"
        sess.write_text(json.dumps({"updated": 1000.5}), encoding="utf-8")
        _touch(sess, 2000.0)
        _make_stems(vdir, 1500.0)

        assert server._audio_stamp(vdir) == 2500.0
        assert handler._cached_stems(vdir) == []

    # Case 3b: Audio regenerated via newer session.json updated invalidates older stems
    with tempfile.TemporaryDirectory() as tmp:
        vdir = Path(tmp)
        npz = vdir / "compute-x.npz"
        npz.write_bytes(b"npz")
        _touch(npz, 1000.0)
        sess = vdir / "session.json"
        sess.write_text(json.dumps({"updated": 2500.0}), encoding="utf-8")
        _touch(sess, 2500.0)
        _make_stems(vdir, 1500.0)

        assert server._audio_stamp(vdir) == 2500.0
        assert handler._cached_stems(vdir) == []

    # Case 4a: Legacy session.json without updated and no .npy/.npz falls back to mtime
    with tempfile.TemporaryDirectory() as tmp:
        vdir = Path(tmp)
        sess = vdir / "session.json"
        sess.write_text("{}", encoding="utf-8")
        _touch(sess, 1800.0)

        assert server._audio_stamp(vdir) == 1800.0

    # Case 4b: Malformed session.json without .npy/.npz falls back to mtime
    with tempfile.TemporaryDirectory() as tmp:
        vdir = Path(tmp)
        sess = vdir / "session.json"
        sess.write_text("{bad json", encoding="utf-8")
        _touch(sess, 1800.0)

        assert server._audio_stamp(vdir) == 1800.0

    # Case 4c: Legacy session.json without updated but with .npz uses .npz mtime
    with tempfile.TemporaryDirectory() as tmp:
        vdir = Path(tmp)
        npz = vdir / "compute-x.npz"
        npz.write_bytes(b"npz")
        _touch(npz, 1000.0)
        sess = vdir / "session.json"
        sess.write_text("{}", encoding="utf-8")
        _touch(sess, 1800.0)

        assert server._audio_stamp(vdir) == 1000.0

    print("test_audio_stamp: OK")


if __name__ == "__main__":
    main()
