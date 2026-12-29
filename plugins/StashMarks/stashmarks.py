"""Stash raw operation for catalog/status, queued task for local analysis."""
import hashlib
import contextlib
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile
from urllib.error import HTTPError, URLError

from recognition import (DEFAULT_MODEL, PROFILES, Problem, Video, Vision, atlas,
                         coarse_times, intervals, post, refinements)


def stash(connection, query, **variables):
    scheme, port = connection["Scheme"], int(connection["Port"])
    if scheme not in ("http", "https") or not 1 <= port <= 65535:
        raise Problem("Ungültige Stash-Verbindung.")
    headers = {}
    cookie = connection.get("SessionCookie")
    if cookie:
        headers["Cookie"] = cookie["Name"] + "=" + cookie["Value"]
    try:
        data = post(f"{scheme}://127.0.0.1:{port}/graphql",
                    {"query": query, "variables": variables}, headers)
        if data.get("errors") or not data.get("data"):
            raise ValueError
        return data["data"]
    except (OSError, ValueError) as err:
        raise Problem("Stash-Abfrage fehlgeschlagen. Sitzung und GraphQL prüfen.") from err


def catalog(connection, sid):
    data = stash(connection, """query($id:ID!){
        configuration{plugins(include:["StashMarks","StashDiscovery"])}
        findScene(id:$id){files{id path duration}}
    }""", id=sid)
    config = data["configuration"]["plugins"] or {}
    cfg = config.get("StashMarks") or {}
    files = (data.get("findScene") or {}).get("files") or []
    if not files or not files[0].get("duration"):
        raise Problem("Keine Videodatei mit bekannter Dauer gefunden.")
    file = files[0]
    tags = []
    page = 1
    while True:
        batch = stash(connection, """query($page:Int!){
            findTags(filter:{page:$page,per_page:500,sort:"id",direction:ASC}){
                count tags{id name description parents{id}}
            }
        }""", page=page)["findTags"]
        tags.extend(batch["tags"])
        if len(tags) >= batch["count"]:
            break
        if not batch["tags"]:
            raise Problem("Tag-Liste unvollständig. Bitte erneut versuchen.")
        page += 1
    root, actions = atlas(tags, str(cfg.get("root") or "").strip())
    base = (cfg.get("ollama") or "").strip() or ((config.get("StashDiscovery") or {}).get("ollama") or "").strip()
    model = (cfg.get("model") or "").strip() or DEFAULT_MODEL
    info = dict(root=root, tags=actions, model=model, configured=bool(base),
                duration=int(file["duration"]*1000), fileId=str(file["id"]))
    return info, file["path"], base, cfg


def setting(cfg, key, default, limit):
    value = cfg.get(key)
    if value in ("", None):
        return default
    try:
        n = float(value)
        if math.isfinite(n) and 0 <= n <= limit:
            return n
    except (ValueError, TypeError):
        pass
    raise Problem(f"Einstellung {key} muss zwischen 0 und {limit} liegen.")


def read(path):
    if not path.exists():
        return {}
    with path.open(encoding="utf-8") as f:
        return json.load(f)


def save(path, state):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False, encoding="utf-8") as f:
        try:
            json.dump(state, f, separators=(",", ":"), allow_nan=False)
            f.close()
            os.replace(f.name, path)
        finally:
            f.close()
            Path(f.name).unlink(missing_ok=True)


def public(state):
    return {k: v for k, v in state.items() if k not in ("samples", "key")}


def scan(args, info, source, base, cfg, path, state, checkpoint=None):
    profile = args.get("quality")
    if profile not in PROFILES:
        raise Problem("Unbekannte Qualitätsstufe.")
    step, size, fine = PROFILES[profile]
    start, end = args.get("start"), args.get("end")
    if (type(start) is not int or type(end) is not int or
            not 0 <= start < end <= info["duration"] or info["fileId"] != args.get("fileId")):
        raise Problem("Datei oder Zeitbereich ungültig. Szene neu laden.")
    threshold = setting(cfg, "threshold", 55, 100)
    gap = round(setting(cfg, "gap", 1, 15)*1000)
    minimum = round(setting(cfg, "minimum", 0, 60)*1000)
    vision = Vision(base, info["model"])
    tags = info["tags"]
    video = Path(source)
    if not video.is_file():
        raise Problem("Originalvideo ist im Stash-Container nicht erreichbar.")
    stat = video.stat()
    key = hashlib.sha256(json.dumps([1, info, str(video), stat.st_size, stat.st_mtime_ns,
                                     base, profile, start, end], sort_keys=True).encode()).hexdigest()
    old = read(path)
    samples = {}
    if old.get("key") == key and args.get("fresh") is not True:
        samples = {int(t): hits for t, hits in old["samples"].items()}
    state.update(key=key, samples=samples, quality=profile, start=start, end=end,
                 fileId=info["fileId"], root=info["root"], phase="coarse")
    save(path, state)
    decoder = Video(video, size)

    def evaluate(points, phase, offset, weight):
        pending = [t for t in points if t not in samples]
        state.update(phase=phase, total=len(points), completed=len(points)-len(pending))
        save(path, state)
        for i in range(0, len(pending), 3):
            if checkpoint:
                checkpoint(state, offset + weight*state["completed"]/len(points))
            times = pending[i:i+3]
            frames = [decoder.frame(max(start, min(t, end-100))) for t in times]
            hits = [{} for _ in frames]
            for j in range(0, len(tags), 100):
                part = tags[j:j+100]
                predictions = vision.classify(frames, part)
                for record, prediction in zip(hits, predictions):
                    record.update(prediction)
            samples.update(zip(times, hits))
            state["completed"] += len(times)
            save(path, state)
            progress = offset + weight*state["completed"]/len(points)
            print(f"\x01p\x02{progress:.5f}", file=sys.stderr, flush=True)

    try:
        coarse = coarse_times(start, end, step)
        evaluate(coarse, "coarse", 0, .6)
        extra = refinements(coarse, samples, start, end, fine, threshold)
        evaluate(extra, "refine", .6, .4)
        used = {t: samples[t] for t in coarse+extra}
        suggestions = intervals(used, start, end, threshold, gap, minimum)
        state.update(phase="done", suggestions=suggestions, frames=len(used))
        if old.get("suggestions") == suggestions and old.get("key") == key:
            state["decisions"] = old.get("decisions", {})
        save(path, state)
        print("\x01p\x021.0", file=sys.stderr, flush=True)
    finally:
        decoder.close()


def message(error):
    if isinstance(error, Problem):
        return str(error)
    if isinstance(error, HTTPError):
        return f"Ollama meldet HTTP {error.code}. Modellname und Vision-Unterstützung prüfen."
    if isinstance(error, (URLError, TimeoutError, ConnectionError)):
        return "Ollama antwortet nicht. Adresse und Modell-Auslastung prüfen."
    if isinstance(error, OSError):
        return "Dateizugriff fehlgeschlagen. Videopfad und Schreibrechte im Stash-Konfigurationsordner prüfen."
    return f"Scan fehlgeschlagen ({type(error).__name__}). Einstellungen und Modellantwort prüfen."


@contextlib.contextmanager
def locked(path):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with path.open("a+b") as lock:
        try:
            if os.name == "posix":
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            else:
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as err:
            raise Problem("StashMarks ist gerade beschäftigt. Bitte erneut versuchen.") from err
        yield


def run(data):
    args, connection = data["args"], data["server_connection"]
    if "sceneId" in args and not re.fullmatch(r"[1-9][0-9]{0,18}", str(args["sceneId"])):
        raise Problem("Ungültige Szenen-ID.")
    root = Path(connection["Dir"]) / "stashmarks"
    mode = args.get("mode")
    if mode not in ("scan", "status", "catalog"):
        import batch
        return batch.handle(root, connection, args)
    sid = str(args.get("sceneId", ""))
    if not sid:
        raise Problem("Ungültige Szenen-ID.")
    path = root / (sid + ".json")
    if mode == "status":
        return public(read(path))
    if mode == "catalog":
        info, *_ = catalog(connection, sid)
        batch_path = root / "batch" / path.name
        return dict(info, state=public(read(path)), batch=public(read(batch_path)))
    with locked(root / "analysis.lock"):
        state = {"request": str(args.get("request", ""))[:64]}
        try:
            scan(args, *catalog(connection, sid), path, state)
        except Exception as error:
            if "key" not in state:
                state.update({k: v for k, v in read(path).items() if k in ("key", "samples")})
            state.update(phase="error", problem=message(error))
            save(path, state)
            raise Problem(state["problem"]) from error
        return {"count": len(state["suggestions"])}


if __name__ == "__main__":
    try:
        inp = json.load(sys.stdin.buffer)
        result = {"output": run(inp)}
    except Exception as exc:
        result = {"output": {"problem": message(exc)}}
        if globals().get("inp", {}).get("args", {}).get("mode") in ("scan", "work", "enqueue", "resume"):
            result["error"] = message(exc)
    print(json.dumps(result))
