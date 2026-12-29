"""Build a direct Stash source with a versioned archive and SHA-256 index."""
import datetime
import hashlib
import pathlib
import re
import zipfile

root = pathlib.Path(__file__).resolve().parent
manifest = (root / "StashDiscovery.yml").read_text(encoding="utf-8")
version = re.search(r"^version: (\d+\.\d+\.\d+)$", manifest, re.M)[1]
name = f"StashDiscovery-{version}.zip"
package = root / name
files = ["StashDiscovery.yml", "discovery.js", "discovery.css", "query.py", "README.md"]
with zipfile.ZipFile(package, "w") as archive:
    for path in files:
        content = (root / path).read_text(encoding="utf-8").encode("utf-8")
        info = zipfile.ZipInfo(path)
        info.create_system = 3
        info.external_attr = 0o100644 << 16
        archive.writestr(info, content, compress_type=zipfile.ZIP_DEFLATED)
digest = hashlib.sha256(package.read_bytes()).hexdigest()
now = datetime.datetime.now(datetime.timezone.utc)
index = f"""- id: StashDiscovery
  name: Stash Discovery
  metadata:
    description: Deutsche Szenen- und Profilsuche mit optionaler lokaler Ollama-Abfrage
  version: {version}
  date: {now:%Y-%m-%d %H:%M:%S}
  path: {name}
  sha256: {digest}
"""
(root / "index.yml").write_bytes(index.encode("utf-8"))
print(index)
