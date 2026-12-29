"""Build StashMarks from its public runtime files only."""
import datetime
import hashlib
from pathlib import Path
import re
import zipfile

PLUGIN = Path(__file__).resolve().parents[1] / "plugins" / "StashMarks"
FILES = ["StashMarks.yml", "stashmarks.py", "recognition.py", "batch.py", "watch.py",
         "stashmarks.js", "stashmarks.css", "README.md"]


def package(output_dir, revision, check=False):
    if not re.fullmatch(r"[A-Za-z0-9._-]+", revision):
        raise ValueError("Invalid revision")
    manifest = (PLUGIN / FILES[0]).read_text(encoding="utf-8")
    version = re.search(r'^version: "(\d+\.\d+\.\d+)"$', manifest, re.M)[1]
    output_dir.mkdir(parents=True, exist_ok=True)
    archive = output_dir / "StashMarks.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
        for name in FILES:
            z.write(PLUGIN / name, name)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    now = datetime.datetime.now(datetime.timezone.utc)
    index = f"""- id: StashMarks
  name: StashMarks
  metadata:
    description: Markervorschläge mit Tags unter Gruppe 4200, Hintergrundwarteschlange und zentraler Prüfung
  version: "{version}-{revision}"
  date: "{now:%Y-%m-%d %H:%M:%S}"
  path: {archive.name}
  sha256: {digest}
"""
    (output_dir / "index.yml").write_text(index, encoding="utf-8")
    if check:
        with zipfile.ZipFile(archive) as z:
            assert z.namelist() == FILES and z.testzip() is None
            for name in FILES:
                if name.endswith(".py"):
                    compile(z.read(name), name, "exec")
            assert all(name in manifest for name in ("stashmarks.js", "stashmarks.css", "stashmarks.py"))
            assert b'plugin_id:"StashMarks"' in z.read("stashmarks.js")
