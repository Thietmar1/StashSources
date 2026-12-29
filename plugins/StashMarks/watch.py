"""Optional headless timer. Does not start a batch or unpause it."""
import argparse
import json
import os
from pathlib import Path
import time
from urllib import parse, request


class Direct(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def wake():
    base = os.environ.get("STASH_URL","http://127.0.0.1:9999").rstrip("/")
    url = parse.urlsplit(base)
    if url.scheme not in ("http","https") or not url.hostname or url.username or url.query or url.fragment:
        raise ValueError("Invalid STASH_URL")
    headers = {"Content-Type":"application/json"}
    if os.environ.get("STASH_KEY_FILE"):
        headers["ApiKey"] = Path(os.environ["STASH_KEY_FILE"]).read_text(encoding="utf-8").strip()
    payload = {"query":'mutation($args:Map!){runPluginOperation(plugin_id:"StashMarks",args:$args)}',
               "variables":{"args":{"mode":"wake"}}}
    call = request.Request(base+"/graphql", json.dumps(payload).encode(), headers)
    with request.build_opener(request.ProxyHandler({}), Direct()).open(call, timeout=30) as response:
        result = json.load(response)
    if result.get("errors"):
        raise RuntimeError("GraphQL")
    value = result["data"]["runPluginOperation"]
    if isinstance(value,str):
        value = json.loads(value)
    if not value or value.get("problem"):
        raise RuntimeError("StashMarks")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once",action="store_true")
    args = parser.parse_args()
    while True:
        try:
            wake()
        except Exception as error:
            print("StashMarks timer:",type(error).__name__,flush=True)
            if args.once:
                raise SystemExit(1)
        if args.once:
            break
        time.sleep(120)
