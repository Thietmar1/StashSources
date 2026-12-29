import base64
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch
import cv2
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import recognition as rec
import stashmarks as sm


class Speed(unittest.TestCase):
    def test_sheets(self):
        images = [base64.b64encode(cv2.imencode(".jpg",np.full((126,224,3),v,np.uint8))[1]).decode()
                  for v in range(10,250,30)]
        for engine in ("opencv","ffmpeg"):
            if engine == "ffmpeg" and not shutil.which("ffmpeg"):
                continue
            with patch.dict(sys.modules, {"cv2":None} if engine=="ffmpeg" else {}):
                data, rows, cols = rec.contact_sheet(images,224)
            self.assertEqual((rows,cols),(2,4))
            sheet=cv2.imdecode(np.frombuffer(base64.b64decode(data),np.uint8),0)
            for i in range(8):
                self.assertAlmostEqual(int(sheet[66+132*(i//4),115+230*(i%4)]),10+i*30,delta=6)
        model=rec.Vision("http://ollama","demo")
        model.tile_size=224
        output={str(i):([[1,88]] if i%2 else []) for i in range(8)}
        with patch.object(rec,"post",return_value={"message":{"content":json.dumps(output)}}) as send:
            results=model.classify(images,[dict(id="33",name="A")])
            self.assertEqual(results,[{},{"33":88}]*4)
            self.assertEqual(len(send.call_args.args[1]["messages"][0]["images"]),1)
        for bad in ['{"0":[[0,90]]}','{"0":[[1,101]]}','{"0":[[1]]}']:
            with self.assertRaises(rec.Problem):
                rec.parse_response(bad,1,["3"])

    def test_calls(self):
        tags=[dict(id=str(n),name="Tag "+str(n)) for n in range(1,201)]
        self.assertEqual(list(rec.tag_groups(tags)),[tags])
        self.assertEqual(len(list(rec.tag_groups(tags,True))),2)
        long=[dict(id=str(n),name="Name"*30) for n in range(300)]
        self.assertEqual([t for g in rec.tag_groups(long) for t in g],long)
        info=dict(fileId="1",root="3",duration=1980000,tags=tags,model="demo")
        args=dict(quality="low",fileId="1",start=0,end=1980000)
        with tempfile.TemporaryDirectory() as tmp, patch.object(sm,"Video") as video, patch.object(rec.Vision,"classify") as predict:
            path=Path(tmp)/"s.json"
            source=Path(tmp)/"source"
            source.touch()
            video.return_value.frame.side_effect=lambda t:t
            def scan(cfg):
                state={}
                sm.scan(args,info,source,"http://ollama",cfg,path,state)
                return state
            predict.side_effect=lambda images,vocabulary:[{"1":90} if i>=600000 and i<1200000 else {} for i in images]
            state=scan({})
            self.assertEqual((state["frames"],state["calls"]),(80,10))
            self.assertEqual(state["suggestions"],[dict(tag="1",start=600000,end=1200000,score=90)])
            predict.reset_mock()
            scan({})
            predict.assert_not_called()
            self.assertEqual(scan({"lowSeconds":60})["calls"],5)
            with self.assertRaises(rec.Problem):
                scan({"lowSeconds":2})

    def test_partial_vocabulary(self):
        tags=[dict(id=str(n),name="Tag "+str(n)) for n in range(1,252)]
        info=dict(fileId="2",root="3",duration=30000,tags=tags,model="demo")
        args=dict(quality="low",fileId="2",start=0,end=30000)
        with tempfile.TemporaryDirectory() as tmp, patch.object(sm,"Video"), patch.object(rec.Vision,"classify") as predict:
            path=Path(tmp)/"s.json"
            source=Path(tmp)/"source"
            source.touch()
            def scan():
                state={}
                sm.scan(args,info,source,"http://ollama",{},path,state)
                return state
            predict.side_effect=[[{"1":87}]*6,TimeoutError(),[{"251":75}]*6]
            with self.assertRaises(TimeoutError):
                scan()
            result=scan()
            self.assertEqual(result["calls"],2)
            self.assertEqual(predict.call_count,3)
            self.assertEqual(len(predict.call_args.args[1]),1)
            self.assertEqual([item["tag"] for item in result["suggestions"]],["1","251"])

    def test_event_between_samples(self):
        # A five-second event between coarse Low points can remain invisible.
        hits = {}
        for profile in rec.PROFILES:
            step = sm.plan(profile, {}, 1980000)[0]
            points=rec.coarse_times(0,1980000,step)
            hits[profile]=any(15000<=t<20000 for t in points)
        self.assertEqual(hits,dict(low=False,middle=True,high=True))

    def test_upgrade(self):
        info=dict(fileId="1",root="3",duration=200000,tags=[dict(id="1",name="A")],model="demo")
        args=dict(quality="low",fileId="1",start=0,end=200000)
        with tempfile.TemporaryDirectory() as tmp, patch.object(sm,"Video"), patch.object(rec.Vision,"classify") as predict:
            path=Path(tmp)/"s.json"
            source=Path(tmp)/"source"
            source.touch()
            predict.side_effect=lambda images,vocabulary:[{} for image in images]
            sm.scan(args,info,source,"http://ollama",{"classicProfiles":True},path,{})
            previous=sm.read(path)
            self.assertEqual(previous["frames"],40)
            previous["samples"]={k:v for k,v in previous["samples"].items() if int(k)<100000}
            sm.save(path,previous)
            predict.reset_mock()
            result={}
            sm.scan(args,info,source,"http://ollama",{},path,result)
            self.assertEqual(result["frames"],8)
            self.assertEqual(len(predict.call_args.args[0]),4)
