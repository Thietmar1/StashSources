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
import time
from urllib.error import HTTPError, URLError

from recognition import (DEFAULT_MODEL, PROFILES, CLASSIC, Problem, Video, Vision, ROOT_TAG, descendants,
                         coarse_times, intervals, post, refinements, tag_groups)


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


class ExcludedScene(Problem):
    pass


def excluded(scene, cfg):
    entries = {value.strip().casefold() for value in re.split(r"[,;\n]", cfg.get("excludeTags") or "") if value.strip()}
    return any(str(tag["id"]).casefold() in entries or
               (tag.get("name") or "").casefold() in entries
               for tag in (scene or {}).get("tags", []))


def catalog(connection, sid):
    data = stash(connection, """query($id:ID!){
        configuration{plugins(include:["StashMarks","StashDiscovery"])}
        findScene(id:$id){files{id path duration} tags{id name}}
    }""", id=sid)
    config = data["configuration"]["plugins"] or {}
    cfg = config.get("StashMarks") or {}
    if excluded(data.get("findScene"), cfg):
        raise ExcludedScene("Szene durch einen Ausschluss-Tag von StashMarks ausgeschlossen.")
    files = (data.get("findScene") or {}).get("files") or []
    if not files or not files[0].get("duration"):
        raise Problem("Keine Videodatei mit bekannter Dauer gefunden.")
    file = files[0]
    base = (cfg.get("ollama") or "").strip() or ((config.get("StashDiscovery") or {}).get("ollama") or "").strip()
    model = (cfg.get("model") or "").strip() or DEFAULT_MODEL
    info = dict(root=ROOT_TAG, tags=group_tags(connection), model=model, configured=bool(base),
                duration=int(file["duration"]*1000), fileId=str(file["id"]))
    return info, file["path"], base, cfg


def group_tags(connection):
    tags = []
    page = 1
    while True:
        batch = stash(connection, """query($page:Int!,$root:ID!){
            findTags(tag_filter:{parents:{value:[$root],modifier:INCLUDES,depth:-1}},
                     filter:{page:$page,per_page:500,sort:"id",direction:ASC}){
                count tags{id name parents{id}}
            }
        }""", page=page, root=ROOT_TAG)["findTags"]
        tags.extend(batch["tags"])
        if len(tags) >= batch["count"]:
            break
        if not batch["tags"]:
            raise Problem("Tag-Liste unvollständig. Bitte erneut versuchen.")
        page += 1
    return descendants(tags)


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
    return {k: v for k, v in state.items() if k not in ("samples", "key", "partial", "tags")}


def plan(profile, cfg, duration):
    if cfg.get("classicProfiles") is True:
        return (*CLASSIC[profile], 3)
    step, size, fine = PROFILES[profile]
    if profile == "low":
        step = round(1000*setting(cfg, "lowSeconds", 25, 120))
        if step < 5000:
            raise Problem("Low / Fast benötigt mindestens 5 Sekunden pro Stichprobe.")
    # Keep several samples on short preview ranges.
    step = min(step, max(CLASSIC[profile][0], duration//6))
    return step, size, fine, {"low":8, "middle":4, "high":3}[profile]


def scan(args, info, source, base, cfg, path, state, checkpoint=None):
    profile = args.get("quality")
    if profile not in PROFILES:
        raise Problem("Unbekannte Qualitätsstufe.")
    start, end = args.get("start"), args.get("end")
    if (type(start) is not int or type(end) is not int or
            not 0 <= start < end <= info["duration"] or info["fileId"] != args.get("fileId")):
        raise Problem("Datei oder Zeitbereich ungültig. Szene neu laden.")
    step, size, fine, group_size = plan(profile,cfg,end-start)
    classic = cfg.get("classicProfiles") is True
    threshold = setting(cfg, "threshold", 55, 100)
    gap = round(setting(cfg, "gap", 1, 15)*1000)
    minimum = round(setting(cfg, "minimum", 0, 60)*1000)
    vision = Vision(base, info["model"])
    if not classic and profile in ("low","middle"):
        vision.tile_size = size
    tags = info["tags"]
    video = Path(source)
    if not video.is_file():
        raise Problem("Originalvideo ist im Stash-Container nicht erreichbar.")
    stat = video.stat()
    def fingerprint(version):
        return hashlib.sha256(json.dumps([version, info, str(video), stat.st_size, stat.st_mtime_ns,
                                          base, profile, start, end], sort_keys=True).encode()).hexdigest()

    legacy = fingerprint(1)
    key = legacy if classic else fingerprint([2, step, size, fine, group_size])
    old = read(path)
    samples = {}
    reuse = old.get("key") in (key, legacy) and args.get("fresh") is not True
    if reuse:
        samples = {int(t): hits for t, hits in old["samples"].items()}
        if old.get("key") == key and old.get("partial"):
            state["partial"] = old["partial"]
    groups = list(tag_groups(tags, classic))
    state.update(key=key, samples=samples, quality=profile, start=start, end=end,
                 calls=old.get("calls",0) if reuse else 0, seconds=old.get("seconds",0) if reuse else 0,
                 step=step, classic=classic, groups=len(groups),
                 fileId=info["fileId"], root=info["root"], phase="coarse")
    save(path, state)
    decoder = Video(video, size)

    def evaluate(points, phase, offset, weight):
        pending = [t for t in points if t not in samples]
        state.update(phase=phase, total=len(points), completed=len(points)-len(pending))
        save(path, state)
        for i in range(0, len(pending), group_size):
            times = pending[i:i+group_size]
            partial = state.get("partial") or {}
            if partial.get("times") != times:
                partial = {"times":times, "next":0, "hits":[{} for _ in times]}
            hits = partial["hits"]
            frames = None
            for j in range(partial["next"],len(groups)):
                if checkpoint:
                    done = state["completed"] + len(times)*j/len(groups)
                    checkpoint(state, offset + weight*done/len(points))
                if frames is None:
                    frames = [decoder.frame(max(start, min(t, end-100))) for t in times]
                began = time.monotonic()
                predictions = vision.classify(frames, groups[j])
                state["calls"] += 1
                state["seconds"] = round(state["seconds"] + time.monotonic()-began, 3)
                if len(predictions) != len(times):
                    raise Problem("Anzahl der Bilder und Modellantworten stimmt nicht überein.")
                for record, prediction in zip(hits, predictions):
                    record.update(prediction)
                if j+1 < len(groups):
                    partial["next"] = j+1
                    state["partial"] = partial
                    save(path,state)
            state.pop("partial",None)
            samples.update(zip(times, hits))
            state["completed"] += len(times)
            save(path, state)
            progress = offset + weight*state["completed"]/len(points)
            print(f"\x01p\x02{progress:.5f}", file=sys.stderr, flush=True)

    try:
        coarse = coarse_times(start, end, step)
        evaluate(coarse, "coarse", 0, .6 if fine else 1)
        extra = refinements(coarse, samples, start, end, fine, threshold)
        if extra:
            evaluate(extra, "refine", .6, .4)
        used = {t: samples[t] for t in coarse+extra}
        suggestions = intervals(used, start, end, threshold, gap, minimum)
        state.update(phase="done", suggestions=suggestions, frames=len(used), tags=tags)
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
    if mode == "tags":
        return {"tags": group_tags(connection)}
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
        info, _, _, cfg = catalog(connection, sid)
        batch_path = root / "batch" / path.name
        classic = cfg.get("classicProfiles") is True
        profiles = {q:plan(q,cfg,info["duration"]) for q in PROFILES}
        return dict(info, state=public(read(path)), batch=public(read(batch_path)), profiles=profiles,
                    groups=len(list(tag_groups(info["tags"],classic))))
    with locked(root / "analysis.lock"):
        state = {"request": str(args.get("request", ""))[:64]}
        try:
            scan(args, *catalog(connection, sid), path, state)
        except ExcludedScene:
            raise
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
