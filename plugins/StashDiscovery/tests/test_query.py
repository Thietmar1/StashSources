import io
import json
import sys
import unittest
from unittest.mock import patch, Mock
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import query

class TestQuery(unittest.TestCase):
    def test_request(self):
        filters = dict(group="both", shapes=["pear"], minHeight=0, maxHeight=0, hair=[],
                       allTags=["Outdoor"], anyTags=[], excludeTags=[], favorite=False,
                       unseen="any", limit=20, similar="", unsupported=[], cast=["A","B"],
                       exactCast=True, studios=["Testhaus"], excludeStudios=[])
        cfg = {"ollama":"http://ollama.test:11434","model":"gemma4:12b"}
        client = Mock()
        def fake(req, **kw):
            if req.full_url=="http://127.0.0.1:9999/graphql":
                self.assertEqual(req.get_header("Cookie"),"session=secret")
                self.assertIn("StashDiscovery",json.loads(req.data)["query"])
                return io.BytesIO(json.dumps({"data":{"configuration":{"plugins":{
                    "StashDiscovery":{"ollama":cfg["ollama"]}}}}}).encode())
            self.assertEqual(req.full_url, cfg["ollama"]+"/api/generate")
            self.assertIsNone(req.get_header("Cookie"))
            self.assertNotIn("secret", req.data.decode())
            self.assertEqual(json.loads(req.data)["model"],"gemma4:12b")
            self.assertFalse(json.loads(req.data)["think"])
            self.assertIn("Birne", json.loads(req.data)["prompt"])
            return io.BytesIO(json.dumps({"response":json.dumps(filters)}).encode())
        client.open.side_effect=fake
        with patch.object(query.urllib.request, "build_opener", return_value=client), \
             patch("sys.stdin",io.StringIO(json.dumps({
                 "server_connection":{"Scheme":"http","Port":9999,"SessionCookie":{"Name":"session","Value":"secret"}},
                 "args":{"text":"Birne","ollama":"http://ignored.invalid"}}))):
            self.assertEqual(query.main(),{"filters":filters})
            filters.update(cast=["Nora Beispiel","Max Muster"], exactCast=True,
                           studios=["Studio Testhaus"], allTags=["Outdoor"], limit=12)
            filters["shapes"] = query.SHAPES
            self.assertEqual(query.parse("Birne",cfg),{**filters,"shapes":[]})
            filters["shapes"] = ["pear"]
            self.assertEqual(query.parse("Birne",cfg)["shapes"],["pear"])
            filters["exactCast"] = "true"
            with self.assertRaises(ValueError):
                query.parse("Birne",cfg)
            filters["exactCast"] = True
            filters["shapes"]=["wrong"]
            with self.assertRaises(ValueError):
                query.parse("Birne",cfg)
            with self.assertRaises(ValueError):
                query.parse("Birne",dict(cfg,model="qwen:cloud"))
            with self.assertRaises(ValueError):
                query.parse("x"*1201,cfg)

if __name__=="__main__":
    unittest.main()
