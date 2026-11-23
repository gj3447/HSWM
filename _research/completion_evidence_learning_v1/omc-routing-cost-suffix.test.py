import hashlib
import json
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest


ROOT = Path(__file__).resolve().parent
launcher = runpy.run_path(str(ROOT / "omc-routing-cost-suffix"))
bind = launcher["runtime_binding"]


class RuntimeBindingTest(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.workspace = Path(self.temp.name)
        self.revision = "1" * 40
        self.runtime = self.workspace / ".hswm-local/omc-routing-cost/runtime" / self.revision
        module = Path("src/hswm/effect-runtime/node_modules")
        (self.workspace / module).mkdir(parents=True)
        link = self.runtime / module
        link.parent.mkdir(parents=True)
        link.symlink_to(self.workspace / module, target_is_directory=True)
        paths = ("omc-routing-cost-suffix", "routing-cost-resume-managed.sh", "routing-cost-stage-clock.py",
                 "live-routing-resume.mjs", "routing-cost-joined-audit.mjs")
        self.files = {}
        for name in paths:
            path = self.runtime / "_research/completion_evidence_learning_v1" / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(name)
            self.files[path.relative_to(self.runtime).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
        self.manifest = self.runtime / ".routing-runtime.json"
        self.manifest.write_text(json.dumps(dict(contract="hswm-routing-runtime-capsule/v1",
             workspace=str(self.workspace), revision=self.revision, files=self.files)))
        self.digest = hashlib.sha256(self.manifest.read_bytes()).hexdigest()
        self.args = ["--capsule-sha256", self.digest]

    def test_legacy_workspace_stays_the_registered_workdir(self):
        self.assertEqual(bind(self.workspace, []), (self.workspace, False, {}))
        self.assertEqual(bind(self.workspace, ["--describe"]), (self.workspace, True, {}))

    def test_capsule_preserves_original_workspace(self):
        workspace, describe, identity = bind(self.runtime, [*self.args, "--describe"])
        self.assertEqual(workspace, self.workspace)
        self.assertTrue(describe)
        self.assertEqual(identity, dict(source_revision=self.revision, capsule_sha256=self.digest))

    def test_manifest_and_code_drift_fail_closed(self):
        with self.assertRaisesRegex(ValueError, "registered capsule digest"):
            bind(self.runtime, [])
        with self.assertRaisesRegex(ValueError, "registered digest"):
            bind(self.runtime, ["--capsule-sha256", "0" * 64])
        extra = self.runtime / "package.json"
        extra.write_text("{}")
        with self.assertRaisesRegex(ValueError, "runtime files differ"):
            bind(self.runtime, self.args)

    def test_dependencies_cannot_point_at_another_installation(self):
        other = self.workspace / "other"
        other.mkdir()
        link = self.runtime / "src/hswm/effect-runtime/node_modules"
        link.unlink()
        link.symlink_to(other, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "dependencies are not linked"):
            bind(self.runtime, self.args)


if __name__ == "__main__":
    unittest.main()
