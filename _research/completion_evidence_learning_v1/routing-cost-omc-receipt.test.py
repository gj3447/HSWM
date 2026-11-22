from hashlib import sha256
from pathlib import Path
import runpy
import tempfile
import unittest


module = runpy.run_path(str(Path(__file__).with_name('routing-cost-omc-receipt.py')))
inspect_start = module['inspect_start']
failure_output = module['failure_output']
refusal = module['THIN_POOL_REFUSAL']
failed = {'status': 'FAILED', 'returncode': 125, 'transport_error': None,
          'execution_owner': 'scratch', 'execution_host_uid': 'host:dev-01',
          'reservation_semantics': 'DELEGATED_TO_MANAGED_SCRATCH', 'stdout_sha256': sha256(b'').hexdigest()}


class ReceiptClassification(unittest.TestCase):
    def test_terminal_native_refusal_is_a_verified_nonstart(self):
        self.assertEqual(inspect_start(failed, False, b'', refusal),
                         (0, 'STORAGE_GUARD_REFUSED_BEFORE_LEAF_START', 'NEW_INTENT_REQUIRED_AFTER_ADMISSION'))

    def test_unresolved_failures_and_markers_require_reconciliation(self):
        for status, marker, stdout, stderr in [
            (failed, True, b'', refusal),
            ({**failed, 'returncode': 1}, False, b'', refusal),
            ({**failed, 'execution_started': True}, False, b'', refusal),
            ({**failed, 'status': 'UNKNOWN'}, False, b'', refusal),
            (failed, False, b'progress', refusal),
            (failed, False, b'', b'different diagnostic\n'),
        ]:
            with self.subTest(status=status, marker=marker, stdout=stdout, stderr=stderr):
                self.assertEqual(inspect_start(status, marker, stdout, stderr),
                                 (None, 'REQUIRES_RAW_WIRE_AUDIT', 'RECONCILE_EXISTING_ATTEMPT'))

    def test_waiting_intent_keeps_the_same_id(self):
        self.assertEqual(inspect_start({'status': 'WAITING'}, False),
                         (0, 'OMC_WAITING_AND_EXCLUSIVE_LEAF_START_MARKER_ABSENT', 'REUSE_WAITING_INTENT'))

    def test_evidence_must_come_from_the_attempts_private_regular_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary) / module['RUN']
            root.mkdir(mode=0o700)
            stdout, stderr = root / 'stdout', root / 'stderr'
            stdout.write_bytes(b'')
            stderr.write_bytes(refusal)
            stdout.chmod(0o600)
            stderr.chmod(0o600)
            run = {'stdout': str(stdout), 'stderr': str(stderr)}
            self.assertEqual(failure_output(run), (b'', refusal))
            stderr.chmod(0o644)
            self.assertEqual(failure_output(run), (None, None))
            stderr.chmod(0o600)
            moved = root / 'other'
            stderr.rename(moved)
            stderr.symlink_to(moved)
            self.assertEqual(failure_output(run), (None, None))


if __name__ == '__main__':
    unittest.main()
