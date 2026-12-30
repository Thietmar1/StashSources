import contextlib
import datetime
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import batch
import stashmarks as sm
from recognition import Problem, Vision


class QueueTest(unittest.TestCase):
    def setUp(self):
        stack = contextlib.ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.source = self.root / "example.avi"
        self.source.write_bytes(b"fixture")
        self.cfg = {}
        self.tags = [dict(id="3",name="A"),dict(id="5",name="B")]
        stack.enter_context(patch.object(sm,"group_tags",side_effect=lambda conn:self.tags))
        self.jobs, self.created = [], []
        self.scenes = [dict(id=str(n), title="Test "+str(n), files=[dict(id=str(n),duration=20)],
                            scene_markers=[]) for n in range(1,8)]
        self.scenes[0]["scene_markers"] = [dict(primary_tag=dict(id="3"),seconds=4,end_seconds=None)]
        stack.enter_context(patch.object(sm,"stash",side_effect=self.gql))
        stack.enter_context(patch.object(sm,"catalog",side_effect=self.catalog))
        stack.enter_context(patch.object(sm,"Video")).return_value.frame.side_effect = lambda t:t
        self.model = stack.enter_context(patch.object(Vision,"classify",
            side_effect=lambda frames,tags:[{"3":92,"5":68} for t in frames]))

    def catalog(self, conn, sid):
        if sm.excluded(self.scenes[int(sid)-1], self.cfg):
            raise sm.ExcludedScene("Ausschluss-Tag")
        info = dict(root="4200",fileId=sid,model="demo",configured=True,duration=20000,
                    tags=[dict(id="3",name="A"),dict(id="5",name="B")])
        return info,self.source,"http://ollama",self.cfg

    def gql(self, conn, query, **v):
        if "configuration" in query:
            return dict(configuration=dict(plugins={"StashMarks":self.cfg}))
        if "jobQueue" in query:
            return dict(jobQueue=self.jobs)
        if "runPluginTask" in query:
            self.jobs.append(dict(status="READY",description="Running plugin task: "+v["name"]))
            return {"runPluginTask":"8"}
        if "findScenes" in query:
            scenes=[s for s in self.scenes if v["ids"] is None or s["id"] in v["ids"]]
            return dict(findScenes=dict(count=len(scenes),scenes=scenes))
        if "findScene" in query:
            return dict(findScene=self.scenes[int(v["id"])-1])
        if "sceneMarkerCreate" in query:
            self.created.append(v["input"])
            return dict(sceneMarkerCreate=dict(id="12"))
        raise AssertionError(query)

    def call(self, mode, **kwargs):
        return batch.handle(self.root,{},dict(mode=mode,**kwargs))

    def work(self):
        self.jobs.clear()
        return self.call("work")

    def test_excluded_scene_skipped_before_limit_and_after_enqueue(self):
        self.cfg["excludeTags"] = "42"
        self.scenes[0]["tags"] = [{"id": "42", "name": "skip"}]
        self.call("enqueue", scope="all", limit=1)
        self.assertEqual(self.call("overview")["rows"][0]["sid"], "2")
        self.scenes[1]["tags"] = [{"id": "42", "name": "skip"}]
        self.work()
        self.model.assert_not_called()
        self.assertFalse(self.created)
        self.assertEqual(self.call("overview")["counts"], {"skipped": 1})
        self.assertFalse(self.call("overview")["paused"])
        self.scenes[1]["tags"] = []
        self.call("enqueue", scope="selected", ids=["2"])
        self.work()
        self.assertEqual(self.call("overview")["counts"], {"done": 1})

    def test_queue_and_review(self):
        self.call("enqueue",scope="unmarked",limit=2)
        self.call("wake")
        self.assertEqual(len(self.jobs),1)
        self.assertEqual(self.call("overview")["counts"], {"queued":2})
        self.work()
        self.assertFalse(self.created)
        self.assertEqual(len(self.jobs),1)
        self.call("pause")
        self.work()
        self.assertTrue(self.call("overview")["paused"])
        self.assertEqual(self.call("overview")["pending"],2)
        self.call("resume")
        self.work()
        self.assertEqual(self.call("overview",filter="open")["count"],2)
        state=sm.read(self.root/"batch"/"2.json")
        with self.assertRaises(Problem):
            self.call("decision",sceneId="2",request="stale",index=0,action="reject")
        updates=dict(sceneId="2",request=state["request"])
        self.call("decision",**updates,index=0,action="save",changes=dict(tag="5",start=1200,end=4300))
        self.assertEqual(self.created,[dict(scene_id="2",primary_tag_id="5",title="B",seconds=1.2,end_seconds=4.3)])
        with self.assertRaises(Problem):
            self.call("decision",**updates,index=0,action="reject")
        self.call("decision",**updates,index=1,action="reject")
        self.assertEqual(self.call("overview",filter="open")["count"],1)
        self.call("enqueue",scope="selected",ids=["2","3","3"])
        self.assertEqual(self.call("overview")["counts"],{"done":2})

    def test_removed_tag_blocked_on_review_and_auto_save(self):
        self.call("enqueue",scope="selected",ids=["2","3"])
        self.work()
        state = sm.read(self.root/"batch"/"2.json")
        self.tags = self.tags[1:]
        with self.assertRaises(Problem):
            self.call("decision",sceneId="2",request=state["request"],index=0,action="save")
        self.cfg.update(autoSave=True,autoThreshold=90)
        self.work()
        self.assertFalse(self.created)
        self.assertEqual(self.call("overview")["counts"], {"done":2})

    def test_old_group_does_not_block_requeue(self):
        self.call("enqueue",scope="selected",ids=["2"])
        self.work()
        path = self.root/"batch"/"2.json"
        sm.save(path,dict(sm.read(path),root="99"))
        sm.save(self.root/"2.json",dict(root="99",phase="done",start=0,end=20000,fileId="2"))
        self.call("enqueue",scope="unmarked",limit=1)
        self.assertEqual(self.call("overview")["counts"], {"queued":1})

    def test_restart_and_windows(self):
        now=datetime.datetime(2025,1,1,0,45)
        self.assertTrue(batch.in_window({"window":"23:30-05:30"},now))
        self.assertFalse(batch.in_window({"window":"01:00-03:00"},now))
        with self.assertRaises(Problem):
            batch.in_window({"window":"24:00-99:99"},now)
        self.call("enqueue",scope="selected",ids=["4"],quality="middle")
        original=self.model.side_effect
        def stop(frames,tags):
            self.call("pause")
            return original(frames,tags)
        self.model.side_effect=stop
        self.work()
        self.assertFalse(self.jobs)
        self.assertEqual(self.call("overview")["counts"],{"running":1})
        self.assertEqual(self.model.call_count,1)
        self.model.side_effect=original
        self.call("resume")
        self.jobs.clear()  # server restart discards queued Stash jobs
        self.call("wake")
        self.assertEqual(len(self.jobs),1)
        self.work()
        self.assertEqual(self.model.call_args_list[1].args[0][0],14998)
        self.assertEqual(self.call("overview")["counts"],{"done":1})

    def test_new_and_auto(self):
        hook=dict(type="Scene.Create.Post",id=1)
        self.call(None,hookContext=hook)
        self.assertFalse(self.jobs)
        self.cfg.update(autoNew=True,autoSave=True,autoThreshold=90)
        self.call(None,hookContext=hook)
        self.work()
        self.assertFalse(self.created)  # overlapping point marker
        self.call(None,hookContext=dict(type="Scene.Create.Post",id=2))
        self.work()
        self.assertEqual(len(self.created),1)
        self.assertEqual(self.created[0]["primary_tag_id"],"3")
        self.assertEqual(self.call("overview")["pending"],3)

    def test_failures(self):
        self.call("enqueue",scope="all",limit=4)
        self.model.side_effect=TimeoutError()
        for _ in range(3):
            self.work()
        self.assertTrue(self.call("overview")["paused"])
        self.assertEqual(self.call("overview")["counts"],dict(error=3,queued=1))
        self.call("retry")
        self.assertEqual(self.call("overview")["counts"],dict(queued=4))
        self.assertFalse(self.jobs)

    def test_skip(self):
        sm.save(self.root/"2.json",dict(root="4200",tags=self.tags,phase="done",start=0,end=20000,fileId="2"))
        self.call("enqueue",scope="unmarked",limit=1)
        self.assertEqual(self.call("overview")["rows"][0]["sid"],"3")
        self.scenes[2]["scene_markers"]=[dict(id="4")]
        self.work()
        self.assertEqual(self.call("overview")["counts"],dict(skipped=1))
        self.assertFalse(self.model.called)
