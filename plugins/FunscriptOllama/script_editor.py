"""Primary-sidecar editor operations, bound to a Stash scene, without AI access."""
import hashlib
import json
import math
from pathlib import Path
import re

MAX_BYTES = 64 * 1024 * 1024
MAX_POINTS = 1_000_000


def validate_actions(actions, duration=0):
    if not isinstance(actions, list) or not 2 <= len(actions) <= MAX_POINTS:
        raise ValueError("A script needs 2 to 1000000 points")
    clean, previous = [], -1
    for action in actions:
        if not isinstance(action, dict):
            raise ValueError("Invalid point")
        at, pos = action.get("at"), action.get("pos")
        if type(at) is not int or at <= previous or at < 0 or at > 2**53-1:
            raise ValueError("Point times must be nonnegative integer milliseconds in strict order")
        if type(pos) not in (int, float) or not math.isfinite(pos) or not 0 <= pos <= 100:
            raise ValueError("Point positions must be finite numbers from 0 to 100")
        if duration and at > round(duration * 1000) + 50:
            raise ValueError("A point lies beyond the scene duration")
        clean.append({"at": at, "pos": pos})
        previous = at
    return clean


def read_sidecar(path):
    if not path.exists():
        return {"version": "1.0", "inverted": False, "range": 100, "actions": []}, "missing"
    if path.stat().st_size > MAX_BYTES:
        raise ValueError("Script exceeds the editor's 64 MiB limit")
    data = path.read_bytes()
    script = json.loads(data)
    if not isinstance(script, dict):
        raise ValueError("Invalid funscript object")
    script["actions"] = validate_actions(script.get("actions"))
    return script, hashlib.sha256(data).hexdigest()


def editor_operation(stash, args, save, log):
    scene_id = str(args.get("scene_id", ""))
    if not re.fullmatch(r"[1-9][0-9]*", scene_id):
        raise ValueError("Editor requires a positive scene_id")
    scene = stash.find_scene(scene_id, fragment="id files { path duration }")
    if not scene or str(scene.get("id")) != scene_id:
        raise ValueError("Scene not found")
    files = scene.get("files") or []
    if len(files) != 1 or not files[0].get("path"):
        raise ValueError("The editor requires exactly one local video per scene")
    video = Path(files[0]["path"])
    if not video.is_file():
        raise ValueError("Scene video is not accessible to Stash")
    path = video.with_suffix(".funscript")
    # Never follow a script symlink to a different file selected outside Stash.
    if path.is_symlink():
        raise ValueError("Editing symlinked sidecars is not supported")
    duration = float(files[0].get("duration") or 0)
    if not math.isfinite(duration) or duration < 0:
        duration = 0
    script, revision = read_sidecar(path)
    if args["mode"] == "editor_load":
        return {"script": script, "revision": revision, "filename": path.name, "duration": duration}
    if args.get("revision") != revision:
        raise ValueError("Script changed since loading. Export your edits, then reload before saving")
    script["actions"] = validate_actions(args.get("actions"), duration)
    # Retain original metadata, chapters, inversion and range. Only actions change.
    revision = save(path, script, overwrite=revision != "missing", log=log, expected_revision=revision)
    return {"revision": revision, "filename": path.name, "saved": True}
