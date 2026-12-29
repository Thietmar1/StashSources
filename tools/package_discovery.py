"""Package only the public runtime files and documentation for Stash Discovery."""
import datetime
import hashlib
import re
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FILES = ["StashDiscovery.yml", "discovery.js", "discovery.css", "query.py", "README.md"]


def package(output_dir, revision, check=False):
    if not re.fullmatch(r"[A-Za-z0-9._-]+", revision):
        raise ValueError("Invalid revision")
    plugin = ROOT / "plugins" / "StashDiscovery"
    manifest = (plugin / FILES[0]).read_text(encoding="utf-8")
    version = re.search(r"^version: (\d+\.\d+\.\d+)$", manifest, re.M)[1]
    output_dir.mkdir(parents=True, exist_ok=True)
    archive = output_dir / "StashDiscovery.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
        for name in FILES:
            bundle.write(plugin / name, name)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    now = datetime.datetime.now(datetime.timezone.utc)
    index = f"""- id: StashDiscovery
  name: Stash Discovery
  metadata:
    description: Deutsche Szenen- und Profilsuche mit optionaler lokaler Ollama-Abfrage
  version: "{version}-{revision}"
  date: "{now:%Y-%m-%d %H:%M:%S}"
  path: {archive.name}
  sha256: {digest}
"""
    (output_dir / "index.yml").write_text(index, encoding="utf-8")
    if check:
        with zipfile.ZipFile(archive) as bundle:
            assert bundle.namelist() == FILES and bundle.testzip() is None
            compile(bundle.read("query.py"), "query.py", "exec")
            assert all(name in manifest for name in FILES[1:4])
            assert b'plugin_id:"StashDiscovery"' in bundle.read("discovery.js")
