#!/usr/bin/env python3
"""Read the registered suffix intent and a separate current owner plan. Never dispatch."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import stat
import subprocess

STUDY = Path(__file__).resolve().parent
STATE = STUDY.parents[1] / '.hswm-local/omc-routing-cost'
PROGRAM = 'hswm-routing-cost-suffix'
RUN = 'hswm-resume-e4256'
THIN_POOL_REFUSAL = b'storage-guard: refused: Thin pool is critical\n'


def utc(epoch):
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat()


def archive(raw):
    digest = sha256(raw).hexdigest()
    folder = STATE / 'observations'
    folder.mkdir(mode=0o700, exist_ok=True)
    path = folder / (digest + '.json')
    try:
        with path.open('xb') as handle:
            handle.write(raw)
    except FileExistsError:
        if path.read_bytes() != raw:
            raise ValueError('private receipt differs from its digest')
    return digest


def owner_read(*args):
    completed = subprocess.run(['omc', 'launch', *args], capture_output=True, timeout=45)
    value = json.loads(completed.stdout)
    readback = value.get('schema') in {'omc-program-run/1', 'omc-program-plan/1'}
    if not readback or completed.returncode not in {0, 2}:
        raise RuntimeError(f'OMC readback failed for {args[0]}')
    return value, archive(completed.stdout)


def failure_output(run):
    """Use the terminal attempt's own private output files only."""
    try:
        stdout, stderr = Path(run['stdout']), Path(run['stderr'])
        if not stdout.is_absolute() or stdout.parent != stderr.parent or stdout.parent.name != RUN:
            return None, None
        values = []
        for path, expected_name in ((stdout, 'stdout'), (stderr, 'stderr')):
            info = path.stat(follow_symlinks=False)
            if path.name != expected_name or not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o600:
                return None, None
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, 'rb') as handle:
                opened = os.fstat(handle.fileno())
                if ((opened.st_dev, opened.st_ino, opened.st_ctime_ns) != (info.st_dev, info.st_ino, info.st_ctime_ns) or
                        opened.st_size > 4096):
                    return None, None
                data = handle.read(4097)
                if len(data) != opened.st_size or os.fstat(handle.fileno()).st_ctime_ns != opened.st_ctime_ns:
                    return None, None
                values.append(data)
        return tuple(values)
    except (KeyError, OSError, TypeError):
        return None, None


def inspect_start(run, leaf_marker, stdout=None, stderr=None):
    """Determine whether this known OMC attempt could have reached the provider."""
    if not leaf_marker and not run.get('execution_started'):
        if run['status'] == 'WAITING':
            return 0, 'OMC_WAITING_AND_EXCLUSIVE_LEAF_START_MARKER_ABSENT', 'REUSE_WAITING_INTENT'
        if (run['status'] == 'FAILED' and run.get('returncode') == 125 and run.get('transport_error') is None and
                run.get('execution_owner') == 'scratch' and run.get('execution_host_uid') == 'host:dev-01' and
                run.get('reservation_semantics') == 'DELEGATED_TO_MANAGED_SCRATCH' and
                stdout == b'' and run.get('stdout_sha256') == sha256(stdout).hexdigest() and stderr == THIN_POOL_REFUSAL):
            return 0, 'STORAGE_GUARD_REFUSED_BEFORE_LEAF_START', 'NEW_INTENT_REQUIRED_AFTER_ADMISSION'
    return None, 'REQUIRES_RAW_WIRE_AUDIT', 'RECONCILE_EXISTING_ATTEMPT'


def collect(wait_output=None, wait_seconds=None):
    run, show_digest = owner_read('show', RUN)
    prior = json.loads((STUDY / 'routing-cost-omc-attempt-20261122.json').read_bytes())
    request = run['request']
    leaf_sha256 = sha256((STUDY / 'omc-routing-cost-suffix').read_bytes()).hexdigest()
    if (run['run_id'] != RUN or request['program'] != PROGRAM or request['on'] != 'dev-01' or
            request['program_sha256'] != prior['program_binding_sha256'] or
            request['execution_binding_sha256'] != prior['execution_binding_sha256'] or leaf_sha256 != prior['leaf_sha256']):
        raise ValueError('intent binding differs')
    plan, plan_digest = owner_read('plan', PROGRAM, '--on', 'dev-01', '--memory', '1G')
    if plan['program'] != PROGRAM or len(plan['candidates']) != 1 or plan['candidates'][0]['node'] != 'dev-01':
        raise ValueError('current placement plan differs')
    candidate = plan['candidates'][0]
    admission = candidate.get('owner_admission')
    if plan['memory_bytes'] != 1024**3 or (admission and (
            admission['requested_ram_bytes'] != 1024**3 or admission['storage_profile'] != 'hswm-native')):
        raise ValueError('owner profile differs')
    observation_time = admission['observed_epoch'] if admission else candidate.get('observation', {}).get('at')
    start = os.path.lexists(STATE / 'start.json')
    finish = os.path.lexists(STATE / 'result.json')
    output, error_output = failure_output(run) if run['status'] == 'FAILED' else (None, None)
    new_calls, basis, intent = inspect_start(run, start or finish, output, error_output)
    result = {
        'contract': 'hswm-routing-cost-omc-attempt/v1', 'observed_at': datetime.now(timezone.utc).isoformat(),
        'program_id': PROGRAM, 'run_id': RUN, 'original_run_id': 'e42566151d07451b908cc95dc60c6dce',
        'omc_status': run['status'], 'run_updated_at': utc(run['updated_at']),
        'owner_plan_status': plan['status'], 'owner_observed_at': utc(observation_time) if observation_time is not None else None,
        'owner_admission': admission, 'leaf_start_marker_present': start,
        'leaf_completion_marker_present': finish, 'observed_new_calls': new_calls,
        'new_calls_basis': basis, 'resume_intent': intent,
        'terminal_stderr_sha256': sha256(error_output).hexdigest() if error_output is not None else None,
        'historical_calls': 78, 'historical_tokens': 232016, 'maximum_new_calls': 42, 'maximum_new_tokens': 247984,
        'program_binding_sha256': run['request']['program_sha256'], 'execution_binding_sha256': run['request']['execution_binding_sha256'],
        'leaf_sha256': leaf_sha256,
        'omc_storage_profile_commit': 'f5fa79f', 'omc_diagnostics_commit': '4136547',
        'show_sha256': show_digest, 'current_plan_sha256': plan_digest,
    }
    if wait_output is not None:
        raw = wait_output.read_bytes()
        final = json.loads(raw)
        if final['run_id'] != RUN or final['request'] != run['request'] or not 0 < wait_seconds <= 3600:
            raise ValueError('returned wait result differs from this intent')
        result['completed_wait'] = {'configured_wait_seconds': wait_seconds, 'returned_status': final['status'], 'returned_update_at': utc(final['updated_at']), 'sha256': archive(raw)}
    return result


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--wait-output', type=Path)
    parser.add_argument('--wait-seconds', type=int)
    args = parser.parse_args()
    if (args.wait_output is None) != (args.wait_seconds is None):
        parser.error('supply both wait arguments together')
    print(json.dumps(collect(args.wait_output, args.wait_seconds), ensure_ascii=False, indent=2))
