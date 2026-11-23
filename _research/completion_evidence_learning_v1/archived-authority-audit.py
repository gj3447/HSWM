"""Verify historic model requests against their exact native Step/Learn journal."""
import argparse
import copy
import hashlib
import json
import os
import re
import stat
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

OWNER = "owner:completion-evidence-study"
GRANT = "completion-evidence-study"
SCOPE = "isolated-study"
PERMISSION = "REFERENCE_GRANT_MATCHED_NOT_CANONICAL_PERMIT"
JOURNAL = "hswm-canonical-atom-v2-state-journal/v1"
JOURNAL_MEDIA = "application/vnd.hswm.canonical-atom-v2-state-journal+json"
SHA256 = re.compile(r"[0-9a-f]{64}\Z")
SLOT_DOMAIN = "hswm-canonical-atom-v2-state-journal-slot/v1"
MAX_FILE_BYTES = 2 * 1024 * 1024


class AuditError(ValueError):
    pass


def need(condition, detail):
    if not condition:
        raise AuditError(detail)


def digest(body):
    return hashlib.sha256(body).hexdigest()


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")


def parse(body):
    def unique(pairs):
        result = dict(pairs)
        need(len(result) == len(pairs), "duplicate JSON member in archive")
        return result

    def reject_constant(token):
        raise AuditError("non-JSON numeric constant in archive: " + token)

    return json.loads(body.decode("utf-8"), object_pairs_hook=unique, parse_constant=reject_constant)


def key(value):
    return value["schemaVersion"], value["lineageId"], value["atomUid"], value["revisionId"]


def signature(info):
    return info.st_dev, info.st_ino, info.st_mode, info.st_size, info.st_mtime_ns, info.st_ctime_ns


class Archive:
    def __init__(self, root):
        self.root = root.resolve(strict=True)
        self.files = {}
        self.directories = {}

    def children(self, path):
        directory = self.root / path
        info = directory.lstat()
        need(stat.S_ISDIR(info.st_mode), "archive directory is not physical")
        names = tuple(sorted(entry.name for entry in directory.iterdir()))
        last = self.directories.setdefault(directory, (signature(info), names))
        need(last == (signature(info), names), "archive directory changed while reading")
        return names

    def read(self, path):
        target = self.root / path
        descriptor = os.open(target, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(descriptor, "rb") as stream:
            stamp = signature(os.fstat(stream.fileno()))
            need(stat.S_ISREG(stamp[2]) and 0 < stamp[3] <= MAX_FILE_BYTES, "invalid archive file")
            data = stream.read(MAX_FILE_BYTES + 1)
            need(len(data) == stamp[3] and signature(os.fstat(stream.fileno())) == stamp, "archive file changed while reading")
        previous = self.files.setdefault(target, (stamp, data))
        need(previous == (stamp, data), "archive file changed between linked reads")
        return data

    def json(self, path):
        return parse(self.read(path))

    def same_inode(self, first, second):
        return self.files[self.root / first][0][:2] == self.files[self.root / second][0][:2]

    def unchanged(self):
        for path, (stamp, _) in self.files.items():
            need(signature(path.lstat()) == stamp, "archive file changed during audit")
        for path, (stamp, names) in self.directories.items():
            need(signature(path.lstat()) == stamp and tuple(sorted(x.name for x in path.iterdir())) == names,
                 "archive inventory changed during audit")

    def content(self, store, descriptor):
        sha = descriptor["sha256"]
        need(bool(SHA256.fullmatch(sha)), "invalid content digest")
        raw = self.read(Path(store) / "objects" / sha)
        need(digest(raw) == sha and len(raw) == descriptor["byteLength"], "content differs from archived descriptor")
        return raw


def role_identity(reference):
    return reference["referenceType"], reference["role"], key(reference["target"])


def validate_references(atom, atoms, schema_kinds):
    kind = schema_kinds[atom["kind"]]
    references = atom["references"]
    need(atom["lifecycle"] == "ADMITTED" and atom["responsibilityOwner"] in kind["allowedOwners"] and
         len(references) >= kind["minimumArity"], "admitted atom lacks its schema owner or arity")
    contracts = {(relation["referenceType"], role["role"]): role
                 for relation in kind["referenceContracts"] for role in relation["roles"]}
    counts = dict.fromkeys(contracts, 0)
    for ref in references:
        label = ref["referenceType"], ref["role"]
        target = atoms.get(key(ref["target"]))
        need(label in contracts and target is not None and target["kind"] in contracts[label]["targetKinds"],
             "typed reference has no admitted target")
        counts[label] += 1
    need(all(roles["minimum"] <= counts[label] <= roles["maximum"] for label, roles in contracts.items()),
         "typed reference role count differs from schema")


def state_digest(schema_version, revision, atoms, transitions):
    return digest(canonical({"schemaVersion": schema_version, "revision": revision, "bootstrapClosed": revision != 0,
                             "atoms": [atoms[k] for k in sorted(atoms)], "acceptedTransitionIds": transitions}))


@dataclass
class Store:
    path: Path
    schema: dict
    states: dict
    commits: dict
    head: str


def audit_store(archive, arm):
    path = Path("stores") / arm
    need({"schema-bindings", "journal-slots", "journal-objects", "objects"}.issubset(archive.children(path)),
         "native store layout is incomplete")
    archive.children(path / "objects")
    schema_path = path / "schema-bindings"
    bindings = archive.children(schema_path)
    need(len(bindings) == 1, "expected one schema binding in historical study store")
    schema = archive.json(schema_path / bindings[0])
    definition = parse(archive.content(path, schema["content"]))
    version = schema["schemaVersion"]
    need(definition["schemaVersion"] == version and [x["address"] for x in definition["owners"]] == [OWNER],
         "historical schema owner differs from pinned bootstrap")
    schema_kinds = {spec["kind"]: spec for spec in definition["kinds"]}
    slots = archive.children(path / "journal-slots")
    need(1 <= len(slots) <= 256, "historical journal slot count exceeds audit range")
    objects = set(archive.children(path / "journal-objects"))
    states, commits = {}, {}
    atoms, transitions, predecessor = {}, [], None
    previous = state_digest(version, 0, atoms, transitions)
    for revision in range(len(slots)):
        name = digest(f"{SLOT_DOMAIN}\0completion-evidence-study\0{schema['content']['sha256']}\0{revision}".encode())
        need(name in slots, "journal slot is not the contiguous registered revision")
        slot = path / "journal-slots" / name
        body = archive.read(slot)
        record = parse(body)
        sha = digest(body)
        object_path = path / "journal-objects" / sha
        need(sha in objects and archive.read(object_path) == body and archive.same_inode(slot, object_path),
             "journal slot is not the exact content-addressed object")
        need(record["stateRevision"] == revision and record["contractVersion"] == JOURNAL and
             record["journalLineageId"] == "completion-evidence-study" and record["schema"] == schema and
             record["predecessor"] == predecessor and record["encoding"] == "hswm-canonical-json/v1",
             "journal header or predecessor differs from exact native lineage")
        if revision == 0:
            need(record["_tag"] == "CanonicalAtomV2StateJournalGenesis" and record["bootstrapClosed"] is False,
                 "missing native genesis")
        else:
            need(record["_tag"] == "CanonicalAtomV2StateJournalCommit" and record["previousStateSha256"] == previous,
                 "journal previous state differs from reconstructed state")
            receipt, writes = record["receipt"], record["writeBindings"]
            need(receipt["previousStateRevision"] == revision - 1 and receipt["nextStateRevision"] == revision and
                 receipt["schemaVersion"] == version and receipt["decision"] == "ACCEPTED" and
                 receipt["scope"] == SCOPE and receipt["authorizationRef"] == GRANT and
                 receipt["guard"] == {"ownerTotality": "PASSED", "permission": PERMISSION,
                                      "references": "PASSED", "revision": "PASSED", "schema": "PASSED"},
                 "native receipt does not record the pinned reference grant and guards")
            read_set = [key(item) for item in receipt["readSet"]]
            write_set = [key(item["key"]) for item in writes]
            need(read_set == sorted(set(read_set)) and all(k in atoms for k in read_set) and
                 write_set == sorted(set(write_set)) and [key(item) for item in receipt["writeSet"]] == write_set and
                 not set(write_set).intersection(atoms) and receipt["transitionId"] not in transitions,
                 "native read set, write set or unique transition differs")
            new = {}
            for binding, identity in zip(writes, write_set, strict=True):
                atom = parse(archive.content(path, binding["envelope"]))
                need(key(atom["key"]) == identity and atom["content"] == binding["payload"],
                     "write envelope differs from its atom key or bound payload")
                archive.content(path, binding["payload"])
                if identity[-1] > 0:
                    prior = identity[:-1] + (identity[-1] - 1,)
                    need(prior in atoms and atoms[prior]["responsibilityOwner"] == atom["responsibilityOwner"] and
                         any(ref["referenceType"] == "hswm:reference:supersedes" and key(ref["target"]) == prior
                             for ref in atom["references"]), "atom revision is not an exact owner successor")
                new[identity] = atom
            atoms = {**atoms, **new}
            for atom in new.values():
                validate_references(atom, atoms, schema_kinds)
            transitions.append(receipt["transitionId"])
        need(record["resultingStateSha256"] == state_digest(version, revision, atoms, transitions),
             "native resulting state digest differs from independent replay")
        previous = record["resultingStateSha256"]
        predecessor = {"sha256": sha, "byteLength": len(body), "mediaType": JOURNAL_MEDIA}
        states[revision] = atoms
        commits[revision] = record
    return Store(path, schema, states, commits, predecessor["sha256"])


def verify_frames(archive, store, frames, state, revision, event, allowed, registered_sources):
    need(frames, "model request has no native relation frames")
    roles = 0
    for frame in frames:
        relation = frame["relation"]
        atom = state.get(key(relation["key"]))
        need(atom is not None and atom["kind"] == "semantic_relation" and frame["stateRevision"] == revision and
             frame["event"] == event and atom["responsibilityOwner"] == relation["owner"] and
             parse(archive.content(store.path, atom["content"])) == relation["semantic"],
             "request relation differs from its admitted native frame")
        expected = [role_identity(ref) for ref in atom["references"] if ref["referenceType"] != "hswm:reference:supersedes"]
        actual = [(item["referenceType"], item["role"], key(item["key"])) for item in frame["roles"]]
        need(expected == actual, "request roles differ from ordered native relation references")
        for item in frame["roles"]:
            target = state[key(item["key"])]
            body = archive.content(store.path, target["content"])
            need(item["owner"] == target["responsibilityOwner"] and digest(body) == item["contentSha256"] and
                 body == item["contentUtf8"].encode("utf-8"), "request role content differs from admitted source bytes")
            if item["role"] == "evidence":
                uid = item["key"]["atomUid"]
                source_id = uid.removeprefix("source:")
                need(uid.startswith("source:") and source_id in allowed and source_id in registered_sources and
                     body == registered_sources[source_id].encode("utf-8"),
                     "request evidence lies outside its exact registered source scope")
            roles += 1
    return roles


def verify_learn(archive, store, result, revision):
    post = store.commits[revision + 1]
    proposal, execution, readback = result["proposal"], result["execution"], result["readback"]
    candidate = proposal["candidate"]
    command, receipt = candidate["command"], post["receipt"]
    expected = ("transitionId", "schemaVersion", "actorClaim", "authorizationRef", "scope", "decidedAt", "traceRef", "provenanceSha256")
    need(result["status"] == "UPDATED" and candidate["schemaContentSha256"] == store.schema["content"]["sha256"] and
         command["expectedStateRevision"] == revision and all(command[field] == receipt[field] for field in expected) and
         command["authorizationRef"] == GRANT and command["scope"] == SCOPE,
         "learning command differs from the recorded grant or admission")
    need(sorted(key(item) for item in command["readSet"]) == [key(item) for item in receipt["readSet"]]
         and candidate["writeBindings"] == post["writeBindings"] and len(command["writes"]) == 1,
         "learning command differs from the recorded read or write set")
    required = {key(execution["selection"]["policyKey"])}
    for frame in execution["assembly"]["payload"]["frames"]:
        required.add(key(frame["relation"]["key"]))
        required.update(key(role["key"]) for role in frame["roles"])
    need(required.issubset({key(item) for item in receipt["readSet"]}),
         "learning read set lost an exact transmitted source or selected W")
    atom = command["writes"][0]
    need(atom["provenance"]["sourceRef"] == execution["selection"]["policyKey"] and
         atom == readback["atom"] == store.states[revision + 1][key(proposal["policyKey"])] and
         atom["responsibilityOwner"] == OWNER and atom["kind"] == "semantic_context_policy",
         "learning readback differs from the exact admitted owner revision")
    need(parse(archive.content(store.path, atom["content"])) == readback["policy"] == proposal["policy"],
         "learning weights differ from the admitted payload")
    outcome = proposal["outcomeContent"]
    observed = parse(archive.content(store.path, outcome))
    assessment = result["assessment"]
    need(outcome["sha256"] == atom["provenance"]["evidenceSha256"] == command["provenanceSha256"] and
         observed["traceContent"] == execution["trace"]["traceContent"] and
         (observed["reward"], observed["observed"], observed["source"]) ==
         (assessment["reward"], assessment["observed"], assessment["source"]),
         "learning outcome is not bound to its original request and evaluator")
    return post["resultingStateSha256"]


def allowed_sources(plan, case):
    groups = {"dev": ("developmentSources",), "train": ("trainingSources",),
              "test": ("developmentSources", "trainingSources", "holdoutSources")}
    return ["root", *(name for group in groups[case["split"]] for name in plan[group])]


def verify_policy_snapshot(archive, store, revision, reported):
    latest = {}
    for identity, atom in store.states[revision].items():
        if atom["kind"] == "semantic_context_policy":
            previous = latest.get(identity[:-1])
            if previous is None or identity[-1] > previous["key"]["revisionId"]:
                latest[identity[:-1]] = atom
    need(len(reported) == len(latest) and {key(item["key"])[:-1] for item in reported} == latest.keys(),
         "episode W snapshot omits or adds a policy lineage")
    for entry in reported:
        atom = latest[key(entry["key"])[:-1]]
        need(entry["key"] == atom["key"] and entry["content"] == atom["content"] and
             entry["policy"] == parse(archive.content(store.path, atom["content"])),
             "episode W snapshot differs from its exact native revision")


def verify_step(archive, store, row, index, model, plan, case, registered_sources):
    wire = row["wireIds"][index]
    result = row["result"]["hops"][index]["result"]
    execution, train = result["execution"], row["mode"] == "TRAIN"
    revision = row["beforeRevision"] + (index if train else 0)
    state = store.states[revision]
    trace, assembly, selection = execution["trace"], execution["assembly"], execution["selection"]
    recorded = parse(archive.content(store.path, trace["traceContent"]))
    native_request = parse(archive.content(store.path, trace["requestContent"]))
    need(recorded == {name: value for name, value in trace.items() if name != "traceContent"} and
         native_request["assembly"] == assembly and trace["planSha256"] == assembly["planSha256"] == selection["planSha256"] and
         trace["observedStatus"] == "PREDICTION_ONLY" and trace["canonicalWrite"] is False,
         "native request and prediction trace differ")
    required_policy = state.get(key(selection["policyKey"]))
    need(required_policy is not None and required_policy["kind"] == "semantic_context_policy" and
         required_policy["content"] == selection["policyContent"] and
         all(k[:-1] != key(selection["policyKey"])[:-1] or k[-1] <= key(selection["policyKey"])[-1] for k in state),
         "request used a missing or superseded native W")
    archive.content(store.path, selection["policyContent"])
    event = assembly["payload"]["event"]
    allowed = allowed_sources(plan, case)
    previous = None if index == 0 else row["result"]["hops"][index - 1]["result"]["execution"]["trace"]["traceContent"]["sha256"]
    need(json.loads(event) == {"question": case["question"], "hop": index, "previous": previous,
                              "remainingHops": plan["maximumHops"] - index, "allowedResources": allowed},
         "native request lost the registered question, source scope or previous trace")
    role_count = verify_frames(archive, store, assembly["payload"]["frames"], state, revision, event, allowed, registered_sources)
    request_raw = archive.content(store.path, trace["transport"]["request"])
    response_raw = archive.content(store.path, trace["transport"]["response"])
    need(request_raw == archive.read(f"wire/{wire}-request.body") and
         response_raw == archive.read(f"wire/{wire}-response.body"), "native request or response differs from archived wire bytes")
    request, response = parse(request_raw), parse(response_raw)
    recorded_reply = archive.json(f"wire/{wire}-response.json")
    need(request == archive.json(f"wire/{wire}-request.json") and
         all(recorded_reply[field] == row[field] for field in ("arm", "caseId", "label")) and
         recorded_reply["response"] == response and request["model"] == response["model"] == model and
         request["max_tokens"] == plan["maxTokens"] and request["messages"][0]["content"] == native_request["prompt"],
         "raw model request, outcome or declared model differs from archive")
    predicted = parse(archive.content(store.path, trace["responseContent"]))
    need(predicted == json.loads(response["choices"][0]["message"]["content"]) and
         predicted["prediction"] == trace["prediction"], "observed model response differs from native prediction")
    usage = response["usage"]
    need(usage["total_tokens"] == usage["prompt_tokens"] + usage["completion_tokens"] > 0,
         "archived response usage is inconsistent")
    if train:
        verify_learn(archive, store, result, revision)
    else:
        need(result["status"] == "AUDITED" and result["proposal"] is None and result["readback"] is None,
             "AUDIT contains a canonical write")
    return wire, usage["total_tokens"], role_count, response.get("created")


def rejects(check, expected):
    try:
        check()
    except AuditError as error:
        need(expected in str(error), "tamper probe did not reach the intended guard")
    else:
        raise AuditError("tamper probe was accepted")


def prove_tamper_refusals(archive, store, row, plan, case, registered_sources):
    result = row["result"]["hops"][0]["result"]
    frames = result["execution"]["assembly"]["payload"]["frames"]
    revision = row["beforeRevision"]
    corrupted_roles = copy.deepcopy(frames)
    corrupted_roles[0]["roles"][0]["owner"] = "owner:unexpected"
    event = result["execution"]["assembly"]["payload"]["event"]
    allowed = allowed_sources(plan, case)
    rejects(lambda: verify_frames(archive, store, corrupted_roles, store.states[revision], revision, event, allowed, registered_sources),
            "role content differs")
    rejects(lambda: verify_frames(archive, store, frames, store.states[revision], revision, event, [], registered_sources),
            "outside its exact registered source scope")
    corrupted_grant = copy.deepcopy(result)
    corrupted_grant["proposal"]["candidate"]["command"]["scope"] = "other-scope"
    rejects(lambda: verify_learn(archive, store, corrupted_grant, revision), "recorded grant")
    omitted_read = copy.deepcopy(result)
    omitted_read["proposal"]["candidate"]["command"]["readSet"].pop()
    rejects(lambda: verify_learn(archive, store, omitted_read, revision), "recorded read or write set")
    return ["changed-role-owner", "wrong-source-scope", "wrong-grant-scope", "omitted-learning-read"]


def audit_study(archive, historical, seed_sha256):
    expected = historical["result"]
    plan_sha256 = digest(archive.read("plan.json"))
    plan = archive.json("plan.json")
    access = archive.json("access.json")
    model = archive.json("model.json")["id"]
    need(plan_sha256 == expected["planSha256"] == access["planSha256"] and expected["audit"]["status"] == "PASS" and
         expected["identicalToArchivedCheck"] and access["approvalBasis"] == "CURRENT_USER_REQUEST" and
         access["expiresAt"] == plan["expiresAt"] and (plan["model"] == "UNIQUE_REGISTERED_MODEL" or plan["model"] == model),
         "archive does not match the exact historical plan and access record")
    pins = {Path(pin["path"]).name: pin["sha256"] for pin in plan["pins"]}
    pinned_sources = {}
    for name in ("bootstrap.mjs", "run.mjs", "canonical-atom-v2-domain.js", "canonical-atom-v2-state-journal.js"):
        sha = pins[name]
        need(bool(SHA256.fullmatch(sha)), "invalid historical implementation digest")
        source = archive.read(Path("implementation") / sha)
        need(digest(source) == sha, "pinned original implementation content changed")
        pinned_sources[name] = sha
        if name == "bootstrap.mjs":
            need(f'const owner = "{OWNER}"'.encode() in source and f'const grant = "{GRANT}"'.encode() in source and
                 f'scope: "{SCOPE}"'.encode() in source, "original bootstrap owner or grant differs")
        if name == "run.mjs":
            need(b"authorizationRef: grant" in source and f'scopes: ["{SCOPE}"]'.encode() in source,
                 "original runtime grant declaration differs")
    arm_names = sorted({row["arm"] for row in plan["schedule"]})
    need(tuple(arm_names) == archive.children("stores"), "archive stores differ from scheduled arms")
    stores = {arm: audit_store(archive, arm) for arm in arm_names}
    baseline = len(stores["frozen"].states) - 1
    need(all(store.commits[baseline] == stores["frozen"].commits[baseline] for store in stores.values()) and
         stores["learned"].head == stores["restored"].head and all(
             stores[arm].head == stores["frozen"].head for arm in arm_names if arm not in {"learned", "restored"}),
         "learned/restored or frozen control journal lineage differs")
    expected_rows = tuple(sorted(item["label"] + ".json" for item in plan["schedule"]))
    need(archive.children("rows") == archive.children("attempts") == expected_rows,
         "archived episode rows differ from the registered schedule")
    tokens = steps = learns = roles = dated = snapshots = 0
    cases = {case["id"]: case for case in plan["cases"]}
    registered_sources = {node["id"]: node["source"] for node in plan["nodes"]}
    changed_transitions = set()
    row_pins = []
    tamper = None
    start = datetime.fromisoformat(plan["createdAt"]).timestamp()
    cutoff = datetime.fromisoformat(access["expiresAt"]).timestamp()
    for scheduled in plan["schedule"]:
        label = scheduled["label"]
        row_path = f"rows/{label}.json"
        row = archive.json(row_path)
        attempt = archive.json(f"attempts/{label}.json")
        need(all(row[field] == scheduled[field] for field in ("label", "caseId", "arm", "mode")) and
             attempt == {**scheduled, "pid": row["pid"]} and row["freshProcess"] is True and
             row["calls"] == len(row["wireIds"]) == len(row["result"]["hops"]) and
             row["afterRevision"] - row["beforeRevision"] == (row["calls"] if row["mode"] == "TRAIN" else 0),
             "archived episode identity, call count or state boundary differs")
        store = stores[row["arm"]]
        case = cases[row["caseId"]]
        verify_policy_snapshot(archive, store, row["beforeRevision"], row["before"])
        verify_policy_snapshot(archive, store, row["afterRevision"], row["after"])
        snapshots += 2
        row_tokens = 0
        for index in range(row["calls"]):
            try:
                wire, usage, checked_roles, timestamp = verify_step(archive, store, row, index, model, plan, case, registered_sources)
            except (AuditError, KeyError, TypeError, IndexError) as error:
                raise AuditError(f"{label} hop {index + 1}: {error}") from error
            steps += 1
            need(wire == steps, "archived provider call was reordered or reused")
            if timestamp is not None:
                need(type(timestamp) is int and int(start) <= timestamp <= cutoff,
                     "observed provider timestamp lies outside the archived schedule window")
                dated += 1
            row_tokens += usage
            roles += checked_roles
            if row["mode"] == "TRAIN":
                learned_revision = row["beforeRevision"] + index + 1
                need(learned_revision not in changed_transitions, "training journal transition was reused")
                changed_transitions.add(learned_revision)
                learns += 1
        need(row_tokens == row["tokens"], "archived per-episode usage differs from raw responses")
        tokens += row_tokens
        row_pins.append([label, digest(archive.read(row_path))])
        if row["mode"] == "TRAIN" and tamper is None:
            tamper = prove_tamper_refusals(archive, store, row, plan, case, registered_sources)
    need(changed_transitions == set(range(baseline + 1, len(stores["learned"].states))) and tamper,
         "archived trials do not account for every admitted post-bootstrap W transition")
    audit = expected["audit"]
    need((steps, tokens, learns) == (audit["calls"], audit["tokens"], audit["updates"]),
         "independent authority audit differs from the pinned historical execution totals")
    required_wire = {f"{i}-{suffix}" for i in range(1, steps + 1)
                     for suffix in ("request.body", "request.json", "response.body", "response.json", "tokens.json")}
    need(set(archive.children("wire")) == required_wire, "wire archive contains missing or unregistered records")
    archive.unchanged()
    return {"version": historical["version"], "planSha256": plan_sha256,
            "priorNativeRecheckSha256": seed_sha256, "model": model, "archivedCalls": steps, "archivedTokens": tokens,
            "providerTimestampsWithinArchivedWindow": dated, "learningAdmissions": learns, "exactIndividualRoleReads": roles, "exactEpisodeWSnapshots": snapshots,
            "stores": {arm: {"lastRevision": len(store.commits) - 1, "headSha256": store.head,
                             "schemaSha256": store.schema["content"]["sha256"]} for arm, store in sorted(stores.items())},
            "rowInventorySha256": digest(canonical(row_pins)), "historyReceiptPermission": PERMISSION,
            "pinnedImplementation": pinned_sources, "rejectedMutations": tamper, "archiveUnchanged": True, "newProviderCalls": 0}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repository", type=Path)
    parser.add_argument("historical_report", type=Path)
    parser.add_argument("historical_report_sha256")
    args = parser.parse_args()
    body = args.historical_report.read_bytes()
    need(digest(body) == args.historical_report_sha256, "historical audit report digest changed")
    original = parse(body)
    records = original["archivedStudies"]
    need([row["version"] for row in records] == ["v2", "v3"], "expected the recorded real-model v2/v3 cohort")
    reports = []
    for record in records:
        relative = Path(record["studyPath"])
        need(not relative.is_absolute() and len(relative.parts) == 3 and relative.parts[0] == ".hswm-local" and
             relative.parts[1].startswith(f"completion-evidence-{record['version']}-") and relative.name == "study",
             "unexpected source path in historical cohort")
        try:
            reports.append(audit_study(Archive(args.repository / relative), record, args.historical_report_sha256))
        except (AuditError, KeyError, TypeError, IndexError, OSError) as error:
            raise AuditError(f"{record['version']}: {error}") from error
    print(json.dumps({"status": "ARCHIVED_REAL_MODEL_STEP_LEARN_AUTHORITY_REPLAYED",
                      "historicalReportSha256": args.historical_report_sha256, "studies": reports,
                      "newProviderCalls": 0}, ensure_ascii=False))


if __name__ == "__main__":
    main()
