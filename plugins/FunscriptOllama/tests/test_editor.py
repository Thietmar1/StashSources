"""Real sidecar editing and relative amplitude mapping on synthetic movement."""
import json
import math
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from test_plugin import plugin, FakeStash, FakeLog
from script_editor import validate_actions


class EditorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.video = Path(self.tmp.name) / "video.mp4"
        self.video.write_bytes(b"video")
        self.path = self.video.with_suffix(".funscript")
        self.stash = FakeStash([{"id": "1", "files": [{"path": str(self.video), "duration": 20}]}])
        self.log = FakeLog()

    def call(self, mode, **kwargs):
        return plugin.run({"server_connection": {}, "args": {"mode": mode, "scene_id": "1", **kwargs}},
                          stash_factory=lambda _: self.stash, log=self.log)

    def test_create_load_edit_backup_and_metadata_without_ai(self):
        with patch.object(plugin, "vision_client", side_effect=AssertionError("No AI")):
            loaded = self.call("editor_load")
            self.assertEqual(loaded["revision"], "missing")
            points = [{"at": 0, "pos": 25}, {"at": 1000, "pos": 75}]
            self.call("editor_save", revision="missing", actions=points)
            original = json.loads(self.path.read_text())
            original["metadata"] = {"chapters": [{"name": "Keep", "startTime": 0}]}
            original["inverted"] = True
            self.path.write_text(json.dumps(original))
            loaded = self.call("editor_load")
            before = self.path.read_bytes()
            points[0]["pos"] = 40
            saved = self.call("editor_save", revision=loaded["revision"], actions=points,
                              path="ignored-arbitrary-path")
            result = json.loads(self.path.read_text())
            self.assertTrue(saved["saved"])
            self.assertEqual(result["metadata"], original["metadata"])
            self.assertTrue(result["inverted"])
            self.assertEqual(result["actions"], points)
            self.assertEqual(next(self.path.parent.glob("*.bak")).read_bytes(), before)

    def test_stale_revision_cannot_replace_external_edit_or_new_file(self):
        loaded = self.call("editor_load")
        points = [{"at": 0, "pos": 25}, {"at": 1000, "pos": 75}]
        self.path.write_text(json.dumps({"actions": points}))
        before = self.path.read_bytes()
        with self.assertRaisesRegex(ValueError, "changed since loading"):
            self.call("editor_save", revision=loaded["revision"], actions=points)
        self.assertEqual(before, self.path.read_bytes())

    def test_invalid_points_and_duration_do_not_touch_disk(self):
        for points in ([], [{"at": 0, "pos": 0}],
                       [{"at": 0, "pos": 0}, {"at": 0, "pos": 100}],
                       [{"at": 0, "pos": math.nan}, {"at": 100, "pos": 50}],
                       [{"at": False, "pos": 0}, {"at": 100, "pos": 100}],
                       [{"at": 0, "pos": -1}, {"at": 100, "pos": 100}],
                       [{"at": 0, "pos": 0}, {"at": 21000, "pos": 100}]):
            with self.subTest(points=points), self.assertRaises(ValueError):
                self.call("editor_save", revision="missing", actions=points)
            self.assertFalse(self.path.exists())

    def test_unknown_scene_and_multiple_files_rejected(self):
        with self.assertRaises(ValueError):
            self.call("editor_load", scene_id="../../other")
        self.stash.scene_data["1"]["files"].append({"path": str(self.video)})
        with self.assertRaises(ValueError):
            self.call("editor_load")

    def test_change_during_serialization_is_detected_before_publication(self):
        points = [{"at": 0, "pos": 25}, {"at": 1000, "pos": 75}]
        self.path.write_text(json.dumps({"actions": points}))
        loaded = self.call("editor_load")
        real_dump = json.dump
        external = {"actions": [{"at": 0, "pos": 10}, {"at": 1000, "pos": 90}]}
        def delayed_dump(*args, **kwargs):
            self.path.write_text(json.dumps(external))
            return real_dump(*args, **kwargs)
        with patch.object(plugin.json, "dump", side_effect=delayed_dump):
            with self.assertRaisesRegex(ValueError, "changed since loading"):
                self.call("editor_save", revision=loaded["revision"], actions=points)
        self.assertEqual(json.loads(self.path.read_text()), external)
        self.assertEqual(list(self.path.parent.glob("*.bak")), [])


class ContrastTests(unittest.TestCase):
    def signal(self, rate):
        times = np.arange(30 * rate) / rate
        amplitude = np.where(times < 15, 2, 12)
        position = amplitude * np.sin(2 * np.pi * times)
        return [(round(t * 1000), float(m)) for t, m in zip(times, np.diff(position, prepend=position[0]))]

    def test_small_and_large_movements_remain_different_and_timing_unchanged(self):
        for rate in (15, 24, 30):
            samples = self.signal(rate)
            spans = []
            for contrast in (0, 70, 100):
                settings = plugin.configuration({"amplitude_contrast": contrast, "motion_sensitivity": 0})
                points = plugin.finalize_actions([plugin.segment_actions(samples, 300, settings)], 300)
                self.assertEqual([p["at"] for p in points], [t for t, _ in samples])
                values = np.array([p["pos"] for p in points])
                quiet = np.ptp(values[5*rate:10*rate])
                strong = np.ptp(values[20*rate:25*rate])
                spans.append((quiet, strong))
                self.assertTrue(all(abs(b["pos"]-a["pos"]) <= 300*(b["at"]-a["at"])/1000
                                    for a,b in zip(points, points[1:])))
            self.assertLess(spans[1][0], spans[0][0] * 0.6)
            self.assertGreater(spans[1][1], spans[1][0] * 2)
            self.assertLessEqual(spans[2][0], spans[1][0])

    def test_new_option_is_validated_and_invalidates_recovery(self):
        for value in (-1, 101, True, math.nan):
            with self.assertRaises(ValueError):
                plugin.configuration({"amplitude_contrast": value})
        with tempfile.TemporaryDirectory() as directory:
            video = Path(directory) / "v.mp4"; video.write_bytes(b"test")
            a = plugin.recovery_context(video, "1", plugin.configuration({}), False)
            b = plugin.recovery_context(video, "1", plugin.configuration({"amplitude_contrast": 0}), False)
            self.assertNotEqual(a["analysis_sha256"], b["analysis_sha256"])

    def test_faster_motion_has_faster_output_without_invented_timestamps(self):
        settings = plugin.configuration({"motion_sensitivity": 0, "amplitude_contrast": 100})
        outputs = []
        for frequency in (0.5, 2):
            times = np.arange(600) / 30
            measured = 5 * np.sin(2*np.pi*frequency*times)
            samples = [(round(t*1000), float(m)) for t,m in zip(times, np.diff(measured, prepend=0))]
            result = plugin.finalize_actions([plugin.segment_actions(samples, 300, settings)], 300)
            self.assertEqual([a["at"] for a in result], [a for a,_ in samples])
            velocity = [abs(b["pos"]-a["pos"])*1000/(b["at"]-a["at"])
                        for a,b in zip(result, result[1:])]
            outputs.append(float(np.percentile(velocity, 75)))
        self.assertGreater(outputs[1], outputs[0]*1.5)
