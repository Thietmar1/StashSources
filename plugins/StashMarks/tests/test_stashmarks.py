import base64
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import recognition as rec
import stashmarks as sm

TAGS = [
    dict(id="4200", name="Custom group"),
    dict(id="2", name="Movement", description="Made by Tag Atlas", parents=[dict(id="4200")]),
    dict(id="3", name="Running", parents=[dict(id="2"), dict(id="4200")]),
    dict(id="4", name="Outdoors"),
    dict(id="5", name="Walking", parents=[dict(id="2")]),
]


class Recognition(unittest.TestCase):
    def test_exclusion_by_id_or_exact_case_insensitive_name(self):
        scene = {"tags": [{"id": "42", "name": "Skip Me"}]}
        for value in ("42", "skip me", "99; SKIP ME\n100"):
            self.assertTrue(sm.excluded(scene, {"excludeTags": value}))
        for value in ("", "4", "Skip", "Skip Me Too"):
            self.assertFalse(sm.excluded(scene, {"excludeTags": value}))
        self.assertFalse(sm.excluded({}, {"excludeTags": "42"}))

    def test_single_scan_excluded_before_tag_catalog_or_video_access(self):
        data = {"configuration": {"plugins": {"StashMarks": {"excludeTags": "42"}}},
                "findScene": {"tags": [{"id": "42", "name": "skip"}]}}
        with patch.object(sm, "stash", return_value=data) as query, patch.object(sm, "group_tags") as tags:
            with self.assertRaises(sm.ExcludedScene):
                sm.catalog({}, "7")
            query.assert_called_once()
            tags.assert_not_called()

    def test_group_only_including_intermediate_tags_and_cycles(self):
        extra = [dict(id="6", name="Action", description="Made by Tag Atlas"),
                 dict(id="7", name="Other", parents=[dict(id="6")]),
                 dict(id="8", name="Deep", parents=[dict(id="5"), dict(id="7")]),
                 dict(id="4200", name="Custom group", parents=[dict(id="8")])]
        self.assertEqual([x["id"] for x in rec.descendants(TAGS + extra)], ["8", "2", "3", "5"])
        for missing in ([], extra[:2], TAGS[:1]):
            with self.assertRaisesRegex(rec.Problem, "4200"):
                rec.descendants(missing)

    def test_model(self):
        tags = rec.descendants(TAGS)
        model = rec.Vision("http://ollama:11434/", rec.DEFAULT_MODEL)
        with patch.object(rec, "post", return_value={"message":{"content":
                '{"0":[{"label":3,"confidence":80}],"1":[]}'}}) as send:
            self.assertEqual(model.classify(["im1","im2"], tags), [{"5":80}, {}])
            url, payload = send.call_args.args
            self.assertEqual(url, "http://ollama:11434/api/chat")
            self.assertEqual(payload["messages"][0]["images"], ["im1","im2"])
            self.assertNotIn("Outdoors", str(payload))
            self.assertNotIn("Cookie", str(send.call_args))
        for bad in ['{"0":[{"label":0,"confidence":80}]}', '{"0":[{"label":1,"confidence":200}]}',
                    '{"1":[]}', "not JSON", '{"0":[{"label":true,"confidence":0}]}']:
            with self.assertRaises(rec.Problem):
                rec.parse_response(bad, 1, ["3"])

    def test_intervals(self):
        samples = {0:{"a":88}, 1000:{"a":35, "b":91}, 2000:{"a":90,"b":85}, 3000:{}}
        self.assertEqual(rec.intervals(samples,0,3500,55,1000,0),
            [dict(tag="a",start=0,end=2500,score=90), dict(tag="b",start=500,end=2500,score=91)])
        self.assertEqual(len(rec.intervals(samples,0,3500,55,0,0)),3)
        self.assertEqual(rec.intervals(samples,0,3500,55,0,2100),[])
        self.assertEqual(rec.refinements(list(samples),samples,0,3500,250,55),
                         [250,500,750,1250,1500,1750,2250,2500,2750])
        for q, count in zip(("low","middle","high"), (2,5,15)):
            self.assertEqual(len(rec.coarse_times(0,30000,rec.PROFILES[q][0])),count)

    def test_stash_catalog(self):
        def graphql(url, body, headers):
            self.assertEqual(url, "http://127.0.0.1:9999/graphql")
            self.assertEqual(headers["Cookie"], "session=test")
            if "configuration" in body["query"]:
                return {"data":{"configuration":{"plugins":{"StashDiscovery":{"ollama":"http://ollama"}, "StashMarks":{"root":"4"}}},
                                "findScene":{"files":[dict(id="9",duration=3.1,path="/sample")]}}}
            self.assertEqual(body["variables"]["root"], "4200")
            self.assertIn("parents:{value:[$root],modifier:INCLUDES,depth:-1}", body["query"])
            page = body["variables"]["page"]
            return {"data":{"findTags":{"count":5,"tags":TAGS[:2] if page == 1 else TAGS[2:]}}}
        with patch.object(sm,"post",side_effect=graphql):
            info, path, base, _ = sm.catalog(dict(Scheme="http",Port=9999,
                SessionCookie=dict(Name="session",Value="test")),"7")
            self.assertEqual(info["root"], "4200")
            self.assertEqual(info["tags"], rec.descendants(TAGS))
            self.assertEqual((info["duration"],info["model"],path,base), (3100,rec.DEFAULT_MODEL,"/sample","http://ollama"))
        with self.assertRaises(rec.Problem):
            sm.run(dict(args=dict(sceneId="../8"),server_connection={}))

    def test_video_resume(self):
        import cv2
        import numpy as np
        with tempfile.TemporaryDirectory() as tmp:
            video = Path(tmp)/"test.avi"
            out = cv2.VideoWriter(str(video),cv2.VideoWriter_fourcc(*"MJPG"),10,(96,64))
            self.assertTrue(out.isOpened())
            for i in range(80):
                out.write(np.full((64,96,3),255 if 20 <= i < 60 else 0,dtype=np.uint8))
            out.release()
            if shutil.which("ffmpeg"):
                dec = rec.Video(video,448)
                dec.close()
                self.assertTrue(base64.b64decode(dec.frame(3000)).startswith(b"\xff\xd8"))
            info = dict(root="4200",tags=rec.descendants(TAGS),model=rec.DEFAULT_MODEL,duration=8000,fileId="7")
            args = dict(mode="scan",sceneId="1",quality="middle",start=0,end=8000,fileId="7",request="abc")
            def predict(images,tags):
                result = []
                for image in images:
                    frame = cv2.imdecode(np.frombuffer(base64.b64decode(image),dtype=np.uint8),0)
                    result.append({"3":90} if frame.mean()>150 else {})
                return result
            def submit(**extra):
                return sm.run(dict(args={**args,**extra},server_connection={"Dir":tmp}))
            with patch.object(sm,"catalog",return_value=(info,str(video),"http://ollama",{"classicProfiles":True})):
                with patch.object(rec.Vision,"classify",side_effect=[[{},{"3":90},{"3":90}], TimeoutError()]):
                    with self.assertRaises(rec.Problem):
                        submit()
                self.assertEqual(submit(mode="status")["phase"], "error")
                with patch.object(rec.Vision,"classify",side_effect=predict) as call:
                    self.assertEqual(submit(),{"count":1})
                    self.assertEqual(len(call.call_args_list[0].args[0]),1)
                    call.reset_mock()
                    submit()
                    call.assert_not_called()
                    submit(fresh=True)
                    self.assertTrue(call.called)
                state = submit(mode="status")
                self.assertNotIn("samples",state)
                self.assertNotIn(tmp,json.dumps(state))
                self.assertEqual(state["suggestions"],[dict(tag="3",start=1750,end=5750,score=90)])
                self.assertEqual(state["frames"],10)
                with self.assertRaises(rec.Problem):
                    submit(end=9000)


if __name__ == "__main__":
    unittest.main()
