"""Persistent, single-consumer scene queue. Each worker returns its slot to Stash."""
import contextlib
import datetime
import math
import re
import secrets
import sqlite3
import time

import stashmarks as sm
from recognition import Problem, PROFILES

JOB = "StashMarks · Stapel"
FIELDS = "id title files{id duration} scene_markers{id} tags{id name}"
PAGE = 200
SLICE = 300


class Suspend(Exception):
    pass


def database(root):
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    db = sqlite3.connect(root / "queue.sqlite", timeout=10)
    db.row_factory = sqlite3.Row
    db.executescript("""
        CREATE TABLE IF NOT EXISTS items(
            sid TEXT PRIMARY KEY, title TEXT, file TEXT, duration INTEGER, quality TEXT,
            status TEXT, updated REAL, progress REAL DEFAULT 0, total INTEGER DEFAULT 0,
            checked INTEGER DEFAULT 0, elapsed REAL DEFAULT 0, problem TEXT DEFAULT '',
            unmarked INTEGER DEFAULT 0, token TEXT DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS by_status ON items(status,updated);
        CREATE TABLE IF NOT EXISTS timing(
            sid TEXT PRIMARY KEY, token TEXT, mode TEXT, calls INTEGER, seconds REAL
        );
        CREATE TABLE IF NOT EXISTS control(
            id INTEGER PRIMARY KEY, paused INTEGER DEFAULT 0, errors INTEGER DEFAULT 0,
            notice TEXT DEFAULT ''
        );
        INSERT OR IGNORE INTO control(id) VALUES(1);
    """)
    return db


def control(db):
    return db.execute("SELECT * FROM control WHERE id=1").fetchone()


def settings(conn):
    plugins = sm.stash(conn, '{configuration{plugins(include:["StashMarks","StashDiscovery"])}}')["configuration"]["plugins"] or {}
    return plugins.get("StashMarks") or {}


def in_window(cfg, now=None):
    value = (cfg.get("window") or "").strip()
    if not value:
        return True
    if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d", value):
        raise Problem("Zeitfenster im Format 00:00-08:00 eintragen.")
    a, b = value.split("-")
    current = (now or datetime.datetime.now()).strftime("%H:%M")
    return a <= current < b if a < b else current >= a or current < b


def valid_id(value):
    if not re.fullmatch(r"[1-9]\d{0,18}", str(value), re.ASCII):
        raise Problem("Ungültige Szenen-ID.")
    return str(value)


def library(conn, ids, db):
    query = """query($page:Int!,$ids:[ID!]){
        findScenes(ids:$ids,filter:{page:$page,per_page:200,sort:"id",direction:ASC}){
            count scenes{""" + FIELDS + """}
        }
    }"""
    page = 1
    while True:
        chunk = ids[(page-1)*PAGE:page*PAGE] if ids else None
        result = sm.stash(conn, query, page=1 if ids else page, ids=chunk)["findScenes"]
        for scene in result["scenes"]:
            if chunk is None or str(scene["id"]) in chunk:
                yield scene
        # Release the write lock before the next network round trip.
        db.commit()
        if page*PAGE >= (len(ids) if ids else result["count"]):
            break
        if not result["scenes"] and not ids:
            raise Problem("Szenenliste unvollständig.")
        page += 1


def complete(state, file, duration, tags):
    return (state.get("root") == sm.ROOT_TAG and state.get("tags") == tags and
            state.get("phase") == "done" and state.get("fileId") == file and
            state.get("start") == 0 and state.get("end") == duration)


def enqueue(db, root, conn, args, cfg):
    scope = args.get("scope", "unseen")
    if scope not in ("all", "unseen", "unmarked", "selected", "new"):
        raise Problem("Unbekannte Auswahl.")
    quality = args.get("quality") or (cfg.get("batchQuality") or "low").strip().lower()
    if quality not in PROFILES:
        raise Problem("Stapelqualität muss low, middle oder high sein.")
    limit = sm.setting(args, "limit", sm.setting(cfg,"batchLimit",0,1000000),1000000)
    if int(limit) != limit:
        raise Problem("Die maximale Szenenzahl muss ganzzahlig sein.")
    ids = None
    if scope in ("selected", "new"):
        if not isinstance(args.get("ids"), list) or not args["ids"]:
            raise Problem("Zuerst Szenen auswählen.")
        ids = list(dict.fromkeys(valid_id(i) for i in args["ids"]))
    tags = sm.group_tags(conn)
    allowed = {t["id"] for t in tags}
    count = 0
    for scene in library(conn, ids, db):
        if sm.excluded(scene, cfg):
            continue
        sid = valid_id(scene["id"])
        files = scene.get("files") or []
        if not files or not files[0].get("duration") or (scope == "unmarked" and scene["scene_markers"]):
            continue
        file, duration = str(files[0]["id"]), int(files[0]["duration"]*1000)
        old = db.execute("SELECT * FROM items WHERE sid=?", (sid,)).fetchone()
        if old and old["status"] in ("queued","running"):
            continue
        same = old and old["file"] == file and old["duration"] == duration
        if same and old["status"] == "done":
            previous = sm.read(root/"batch"/(sid+".json"))
            if complete(previous, file, duration, tags) and (scope not in ("all","selected") or old["quality"] == quality):
                continue
            # Keep pending reviews when their tags are still part of the group.
            if (previous.get("root") == sm.ROOT_TAG and old["checked"] < old["total"] and
                    all(item["tag"] in allowed for item in previous["suggestions"])):
                continue
        if scope in ("unseen","new","unmarked") and complete(sm.read(root/(sid+".json")),file,duration,tags):
            continue
        changed = db.execute("""INSERT INTO items(sid,title,file,duration,quality,status,updated,unmarked)
                VALUES(?,?,?,?,?,'queued',?,?)
                ON CONFLICT(sid) DO UPDATE SET title=excluded.title,file=excluded.file,duration=excluded.duration,
                quality=excluded.quality,status='queued',updated=excluded.updated,unmarked=excluded.unmarked,
                progress=0,total=0,checked=0,elapsed=0,problem='',token=''
                WHERE items.status NOT IN ('running','queued')""",
                (sid,scene["title"] or "Szene "+sid,file,duration,quality,time.time(),int(scope=="unmarked"))).rowcount
        count += changed
        if limit and count >= limit:
            break
    db.commit()
    return count


def dispatch(db, root, conn, cfg, chain=False):
    if control(db)["paused"] or not in_window(cfg):
        return False
    if not db.execute("SELECT 1 FROM items WHERE status IN ('queued','running') LIMIT 1").fetchone():
        return False
    with sm.locked(root / "dispatch.lock"):
        jobs = sm.stash(conn, "{jobQueue{status description}}")["jobQueue"] or []
        busy = ("READY",) if chain else ("READY","RUNNING","STOPPING")
        if any(JOB in j["description"] and j["status"] in busy for j in jobs):
            return False
        sm.stash(conn, """mutation($name:String!,$args:Map!){
            runPluginTask(plugin_id:"StashMarks",description:$name,args_map:$args)
        }""", name=JOB, args={"mode":"work"})
        return True


def overlap(marker, tag, start, end):
    a, b = marker["seconds"], marker.get("end_seconds")
    return (str(marker["primary_tag"]["id"]) == tag and a < end and
            (b > start if b is not None and b > a else a >= start))


def decide(conn, sid, state, index, action, changes=None, *, names=None):
    if state.get("phase") != "done" or not 0 <= index < len(state["suggestions"]):
        raise Problem("Vorschlag nicht verfügbar.")
    key = str(index)
    decisions = state.setdefault("decisions", {})
    if key in decisions:
        raise Problem("Bereits geprüft. Bitte Seite neu laden.")
    if action == "reject":
        decisions[key] = "rejected"
        return
    if action not in ("save", "auto"):
        raise Problem("Unbekannte Aktion.")
    item = changes or state["suggestions"][index]
    tag, a, b = str(item["tag"]), item["start"], item["end"]
    if names is None:
        names = {t["id"]: t["name"] for t in sm.group_tags(conn)}
    if (state.get("root") != sm.ROOT_TAG or state["suggestions"][index]["tag"] not in names or
            tag not in names or type(a) is not int or type(b) is not int or
            not 0 <= a < b <= state["end"]):
        raise Problem("Tag oder Zeiten ungültig.")
    scene = sm.stash(conn, """query($id:ID!){findScene(id:$id){
        files{id duration} scene_markers{seconds end_seconds primary_tag{id}}
    }}""", id=sid)["findScene"]
    if (not scene or not scene["files"] or str(scene["files"][0]["id"]) != state["fileId"]
            or b/1000 > scene["files"][0]["duration"]):
        raise Problem("Szenendatei wurde geändert.")
    if any(overlap(m, tag, a/1000, b/1000) for m in scene["scene_markers"]):
        if action == "auto":
            return
        raise Problem("Für diesen Tag existiert bereits ein Marker im Zeitbereich.")
    data = sm.stash(conn, """mutation($input:SceneMarkerCreateInput!){
        sceneMarkerCreate(input:$input){id}
    }""", input=dict(scene_id=sid,primary_tag_id=tag,title=names[tag],seconds=a/1000,end_seconds=b/1000))
    decisions[key] = {"marker":data["sceneMarkerCreate"]["id"],"method":action}


def review(db, root, conn, args):
    sid = valid_id(args.get("sceneId"))
    if args.get("action") not in ("save","reject"):
        raise Problem("Ungültige Prüfentscheidung.")
    path = root/"batch"/(sid+".json")
    with sm.locked(path.with_suffix(".lock")):
        row = db.execute("SELECT * FROM items WHERE sid=?", (sid,)).fetchone()
        state = sm.read(path)
        if (not row or row["status"] != "done" or not args.get("request")
                or state.get("request") != args["request"] or row["token"] != args["request"]):
            raise Problem("Die Analyse hat sich geändert. Seite neu laden.")
        decide(conn, sid, state, int(args["index"]), args["action"], args.get("changes"))
        sm.save(path, state)
        with db:
            db.execute("UPDATE items SET checked=? WHERE sid=? AND token=?",
                       (len(state["decisions"]),sid,state["request"]))
    return {"ok":True}


def process(db, root, conn, row, cfg):
    sid, started = row["sid"], time.monotonic()
    path = root/"batch"/(sid+".json")
    state = {"request":row["token"] or secrets.token_hex(12)}
    previous = db.execute("SELECT mode FROM timing WHERE sid=? AND token=?", (sid,state["request"])).fetchone()
    prior = row["elapsed"] if previous and previous["mode"] == timing_mode(cfg,row["quality"]) else 0
    with db:
        db.execute("UPDATE items SET status='running',token=? WHERE sid=?", (state["request"],sid))

    def timing(current):
        db.execute("INSERT OR REPLACE INTO timing VALUES(?,?,?,?,?)",
                   (sid,current["request"], timing_mode(cfg,row["quality"]),current["calls"],current["seconds"]))

    def checkpoint(current, progress):
        elapsed = time.monotonic()-started
        with db:
            timing(current)
            db.execute("UPDATE items SET progress=?,elapsed=? WHERE sid=?",
                       (progress,prior+elapsed,sid))
        if control(db)["paused"] or not in_window(cfg) or elapsed >= SLICE:
            raise Suspend()

    try:
        if row["unmarked"]:
            scene = sm.stash(conn, "query($id:ID!){findScene(id:$id){scene_markers{id}}}", id=sid)["findScene"]
            if not scene or scene["scene_markers"]:
                with db:
                    db.execute("UPDATE items SET status='skipped' WHERE sid=?", (sid,))
                return
        info, source, base, cfg = sm.catalog(conn,sid)
        if info["fileId"] != row["file"] or info["duration"] != row["duration"]:
            raise Problem("Szenendatei wurde geändert. Bitte neu einreihen.")
        cfg = dict(cfg)
        cfg["threshold"] = sm.setting(cfg,"batchThreshold",65,100)
        auto = sm.setting(cfg,"autoThreshold",95,100)
        args = dict(quality=row["quality"],start=0,end=info["duration"],fileId=info["fileId"])
        sm.scan(args,info,source,base,cfg,path,state,checkpoint)
        if cfg.get("autoSave") is True:
            names = {t["id"]: t["name"] for t in sm.group_tags(conn)}
            for i, item in enumerate(state["suggestions"]):
                if item["tag"] in names and str(i) not in state.get("decisions",{}) and item["score"] >= auto:
                    if control(db)["paused"] or not in_window(cfg):
                        break
                    decide(conn,sid,state,i,"auto",names=names)
                    sm.save(path,state)
        elapsed = prior + time.monotonic()-started
        with db:
            timing(state)
            db.execute("""UPDATE items SET status='done',updated=?,progress=1,total=?,checked=?,elapsed=?,
                problem='' WHERE sid=?""", (time.time(),len(state["suggestions"]),
                len(state.get("decisions",{})),elapsed,sid))
            db.execute("UPDATE control SET errors=0")
    except sm.ExcludedScene as error:
        with db:
            db.execute("UPDATE items SET status='skipped',problem=? WHERE sid=?", (str(error),sid))
    except Suspend:
        # Keep the running row first for the next slice, even after a process restart.
        return
    except Exception as error:
        with db:
            db.execute("UPDATE items SET status='error',updated=?,problem=? WHERE sid=?",
                       (time.time(),sm.message(error),sid))
            db.execute("UPDATE control SET errors=errors+1")
            if control(db)["errors"] >= 3:
                db.execute("UPDATE control SET paused=1,notice='Nach drei Fehlern pausiert. Einstellungen prüfen.'")


def timing_mode(cfg, quality):
    return str(sm.plan(quality, cfg, 3600000))


def overview(db, args, cfg):
    where = {"all":"1", "open":"status='done' AND total>checked",
             "active":"status IN ('running','queued')", "error":"status='error'",
             "done":"status='done'"}.get(args.get("filter","all"))
    if not where:
        raise Problem("Ungültiger Filter.")
    page = max(0,min(100000,int(args.get("page",0))))
    counts = dict(db.execute("SELECT status,count(*) FROM items GROUP BY status"))
    pending = db.execute("SELECT coalesce(sum(total-checked),0) FROM items WHERE status='done'").fetchone()[0]
    count = db.execute("SELECT count(*) FROM items WHERE "+where).fetchone()[0]
    rows = db.execute("""SELECT items.sid,title,quality,status,progress,total,checked,problem,calls,seconds
                      FROM items LEFT JOIN timing USING(sid,token) WHERE """+where+
                      """ ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'done' THEN 1 WHEN 'error' THEN 2
                      ELSE 3 END,updated DESC LIMIT 25 OFFSET ?""", (page*25,))
    eta = 0
    for quality in PROFILES:
        remaining = db.execute("""SELECT sum(duration*(1-progress)) FROM items WHERE quality=?
            AND status IN ('running','queued')""", (quality,)).fetchone()[0]
        if remaining:
            ratio = db.execute("""SELECT sum(elapsed)/sum(duration*progress) FROM items JOIN timing USING(sid,token)
                WHERE quality=? AND mode=? AND status IN ('done','running') AND elapsed>=1 AND progress>0""",
                               (quality,timing_mode(cfg,quality))).fetchone()[0]
            if not ratio:
                eta = None
                break
            eta += remaining*ratio
    return dict(rows=[dict(r) for r in rows],count=count,counts=counts,pending=pending,
                eta=math.ceil(eta) if eta else None,paused=bool(control(db)["paused"]),
                notice=control(db)["notice"],window=cfg.get("window") or "",allowed=in_window(cfg),
                auto=cfg.get("autoSave") is True,autoThreshold=sm.setting(cfg,"autoThreshold",95,100),
                quality=cfg.get("batchQuality") or "low",limit=cfg.get("batchLimit"))


def handle(root, conn, args):
    mode = args.get("mode")
    if mode == "wake" and not (root/"queue.sqlite").exists():
        return {"active":False}
    cfg = settings(conn)
    if args.get("hookContext"):
        hook = args["hookContext"]
        if cfg.get("autoNew") is not True or hook.get("type") != "Scene.Create.Post":
            return {"added":0}
        args = {"scope":"new","ids":[valid_id(hook["id"])]}
        mode = "enqueue"
    with contextlib.closing(database(root)) as db:
        if mode == "overview":
            return overview(db,args,cfg)
        if mode == "decision":
            return review(db,root,conn,args)
        if mode == "pause":
            with db:
                db.execute("UPDATE control SET paused=1,notice='Manuell pausiert.'")
            return {"paused":True}
        if mode == "resume":
            with db:
                db.execute("UPDATE control SET paused=0,notice='',errors=0")
        elif mode == "retry":
            with db:
                db.execute("UPDATE items SET status='queued',problem='' WHERE status='error'")
        elif mode == "enqueue":
            in_window(cfg)
            n = enqueue(db,root,conn,args,cfg)
            with db:
                if not control(db)["paused"]:
                    db.execute("UPDATE control SET notice=?", (f"{n} Szenen neu eingereiht.",))
        elif mode == "work":
            if control(db)["paused"] or not in_window(cfg):
                return {"paused":True}
            with sm.locked(root/"analysis.lock"):
                row = db.execute("""SELECT * FROM items WHERE status IN ('queued','running')
                    ORDER BY status='running' DESC,updated LIMIT 1""").fetchone()
                if row:
                    with sm.locked(root/"batch"/(row["sid"]+".lock")):
                        process(db,root,conn,row,cfg)
        elif mode != "wake":
            raise Problem("Unbekannte Stapeloperation.")
        return {"scheduled":dispatch(db,root,conn,cfg,chain=mode=="work")}
