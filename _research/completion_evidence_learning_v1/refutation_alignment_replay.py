"""Local refutation alignment. Keep checked evidence, repeat votes and NLI scores distinct."""

from __future__ import annotations

import argparse
from collections import Counter
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import re
import tempfile

from refutation_relation_witness import relation_witness
from refutation_repeat_signals import repeat_signals
from source_return_selection import _bm25_indexes
from source_return_replay import read_analysis, require, pinned_json
from source_semantic_repair_replay import replay


HERE = Path(__file__).resolve().parent
PREVIOUS = "3f228adbea093fa19750d209e76db694aca5b99d97ac5874ae33bb7a296cceb4"
PROTOCOL = HERE / "refutation-alignment-protocol-20261201.md"


def stable_digest(data):
    return sha256(json.dumps(data, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def scored(model, premise, hypothesis):
    result = model.score(premise, hypothesis)
    scores = [result[k] for k in ("contradiction","neutral","entailment")]
    require(all(math.isfinite(x) and 0 <= x <= 1 for x in scores) and abs(sum(scores)-1) < 0.0001,
            "Invalid three-way model output")
    require(type(result["truncated"]) is bool, "Missing truncation flag")
    return result


def comparison_inputs(question, sentences, cited):
    source = sorted(cited)
    others = sorted([i for i in _bm25_indexes(question,sentences) if i not in cited][:len(cited)])
    return (source, " ".join(sentences[i] for i in source), others, " ".join(sentences[i] for i in others))


def nli_check(model, question, sentences, cited):
    if model is None:
        return {"status":"NOT_RUN", "calls":0, "passes":False}
    if not cited:
        return {"status":"NO_CITATION", "calls":0, "passes":False}
    source, source_text, others, control_text = comparison_inputs(question, sentences, cited)
    raw = scored(model, source_text, question)
    log = {"cited":raw, "sourceIndices":source, "controlIndices":sorted(others),
           "sourceBytes":len(source_text.encode()), "calls":1, "passes":False}
    if len(others) != len(cited):
        return {**log, "status":"NO_MATCHED_CONTROL"}
    control = scored(model, control_text, question)
    margin = raw["contradiction"]-control["contradiction"]
    usable = not raw["truncated"] and not control["truncated"]
    passes = usable and raw["contradiction"] >= 0.8 and margin >= 0.15
    return {**log, "control":control, "controlBytes":len(control_text.encode()), "calls":2,
            "margin":margin, "passes":passes, "status":"SCORED" if usable else "TRUNCATED"}


def corroboration(indices, repeats):
    if repeats is None:
        return {"available":False,"agreeVerdict":False,"commonIndices":[],"passes":False,
                "status":"ARCHIVE_NOT_AVAILABLE","seeds":[]}
    require(len(repeats)==2 and len({r["seed"] for r in repeats})==2, "Expected two repeat seeds")
    traces = [r["traceSha256"] for r in repeats if r["traceSha256"] is not None]
    require(len(traces)==len(set(traces)), "Duplicate repeat trace")
    common = set(indices)
    for r in repeats:
        common.intersection_update(r["indices"])
    available = len(traces)==2
    agrees = available and all(r["verdict"] in ("R","REFUTED") for r in repeats)
    return {"available":available,"agreeVerdict":agrees, "commonIndices":sorted(common), "passes":agrees and bool(common),
            "seeds":repeats}


def assess(question, sentences, original, repeats, model=None):
    cited = original["certificate"]
    require(len(cited)==len(set(cited)) and all(type(i) is int and 0<=i<len(sentences) for i in cited),
            "Invalid historical read set")
    if original["historicalVerdict"]!="REFUTED":
        return {"disposition":"NOT_A_REFUTATION","automatic":False,"nli":{"calls":0,"status":"NOT_TARGETED","passes":False}}
    witness = relation_witness(question, sentences, cited)
    require(witness["status"] in ("VERIFIED","REVIEW") and set(witness["indices"])<=set(cited),
            "Invalid relation witness")
    vote = corroboration(cited, repeats)
    nli = nli_check(model,question,sentences,cited)
    gap = bool(original["lexicallyAbsentGapTerms"])
    checked = original["refutationStatus"]=="REFUTED" or witness["status"]=="VERIFIED"
    if checked:
        disposition = "VERIFIED_SOURCE_CONTRADICTION"
    elif gap:
        disposition = "HOLD_MISSING_COMPONENT"
    elif nli["passes"] and vote["passes"]:
        disposition = "MODEL_AND_REPEAT_REVIEW_CANDIDATE"
    elif vote["passes"]:
        disposition = "REPEATED_CITATION_REVIEW"
    else:
        disposition = "REVIEW_RELATION_OR_SCOPE"
    return {"disposition":disposition,"automatic":checked,"nli":nli,"repeat":vote,"witness":witness,
            "gapFlag":gap, "validatorReadIndices":sorted(cited),
            "reopenedOutsideTop3":sorted(set(cited)-set(original["selected"])),
            "reviewFlags":review_flags(question,[sentences[i] for i in cited],witness)}


def review_flags(question, citations, witness):
    """Post-hoc surface cues to inspect; these cannot establish a contradiction."""
    source = " ".join(citations).casefold()
    claim = question.casefold()
    flags = []
    projection = r"\b(anticipated|projected|forecast|would be expected|predicted to)\b"
    if re.search(projection,source) and not re.search(projection,claim):
        flags.append("FORECAST_IN_CITATION_CHECK_AGAINST_CLAIM")
    if re.search(r"\bratio for\b[^.;]{1,90}\bor\b", source) and not re.search(r"\bor\b",claim):
        flags.append("COMPOSITE_ENDPOINT_IN_CITATION")
    if re.search(r"\bor\b",claim):
        flags.append("CHECK_COVERAGE_OF_CLAIM_ALTERNATIVES")
    if re.search(r"\b(trivial|negligible|appreciably|markedly)\b",claim):
        flags.append("CHECK_MAGNITUDE_AND_MEASUREMENT")
    if witness.get("family")=="OPPOSED_SUBCLAUSE":
        flags.append("OPPOSED_DIRECTION_ON_PART_OF_CLAIM")
    return flags


def cohorts_with_sources(archive, quality):
    previous = replay(archive, quality)
    receipt = pinned_json(HERE/"receipts"/(PREVIOUS+".json"),PREVIOUS)
    require(stable_digest(previous)==receipt["caseLogSha256"],"Prior case log differs from receipt")
    inputs = {}
    expected = {}
    for scope,cases in previous.items():
        arm = archive/"candidate" if scope=="development" else quality
        for uid,case in cases.items():
            row = json.loads((arm/"rows"/f"{uid}-reasoned.json").read_bytes())
            question, _, sentences, _, source_sha, _ = read_analysis(arm,row)
            require(source_sha==case["sourceSha256"] and row["analysis"]["traceSha256"]==case["analysisTrace"],
                    "Wrong source or analysis")
            inputs[uid]=(question,sentences)
            expected[uid]={"sourceSha256":source_sha,"questionSha256":sha256(question.encode()).hexdigest()}
    return previous, inputs, expected


def prepare_verified_inputs(archive, quality, repeat_root, destination=None):
    """Write a private, byte-stable source snapshot after all read-only audits."""
    cohorts, inputs, expected = cohorts_with_sources(archive, quality)
    repeats = repeat_signals(repeat_root, expected)
    payload = {"previous": cohorts, "inputs": inputs, "expected": expected, "repeats": repeats}
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    directory = destination or Path(".hswm-local/refutation-alignment-20261201")
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(directory, 0o700)
    target = directory / "verified-inputs.json"
    if target.exists():
        existing = target.read_bytes()
        if existing == encoded:
            return {"path": str(target), "sha256": sha256(existing).hexdigest(), "bytes": len(existing), "reused": True,
                    "reason": "CONTENT_IDENTICAL"}
        target = directory / f"verified-inputs-{sha256(encoded).hexdigest()[:16]}.json"
        if target.exists():
            existing = target.read_bytes()
            require(existing == encoded, "Content-addressed verified input alias differs")
            return {"path": str(target), "sha256": sha256(existing).hexdigest(), "bytes": len(existing), "reused": True,
                    "reason": "CONTENT_CHANGED_AFTER_REAUDIT"}
    fd, temporary = tempfile.mkstemp(prefix=".verified-inputs-", dir=directory)
    try:
        with os.fdopen(fd, "wb") as output:
            output.write(encoded)
            output.flush()
            os.fsync(output.fileno())
        os.chmod(temporary, 0o600)
        reused = False
        try:
            os.link(temporary, target)
        except FileExistsError:
            require(target.read_bytes() == encoded, "Concurrent verified input payload differs")
            reused = True
        return {"path": str(target), "sha256": sha256(encoded).hexdigest(), "bytes": len(encoded), "reused": reused,
                "reason": "CONTENT_CHANGED_AFTER_REAUDIT" if target.name != "verified-inputs.json" else "CONTENT_IDENTICAL"}
    finally:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass


def evaluate(cohorts, inputs, repeats, model):
    output = {}
    for scope,cases in cohorts.items():
        rows = {}
        for uid,case in sorted(cases.items()):
            question, sentences = inputs[uid]
            outcome = assess(question, sentences, case, repeats["signals"][uid] if repeats else None, model)
            ref_groups = case["referenceGroups"]
            rows[uid] = {**outcome, "citedReferenceComplete": (
                any(set(g)<=set(case["certificate"]) for g in ref_groups) if ref_groups else None
            ), "sourceSha256":case["sourceSha256"], "analysisTrace":case["analysisTrace"],
                         "judgeTrace":case["judgeTrace"], "historicalVerdict":case["historicalVerdict"],
                         "priorStatus":case["refutationStatus"], "gold":case["relation"]}
        output[scope]=rows
    return output, repeats["conditions"] if repeats else None


class BatchScores:
    """Load a local inference session once for the declared pairs."""
    def __init__(self, backend, cohorts, inputs, include_probes):
        pairs = []
        for cases in cohorts.values():
            for uid,case in sorted(cases.items()):
                cited=case["certificate"]
                if case["historicalVerdict"]=="REFUTED" and cited:
                    question,sentences=inputs[uid]
                    _,premise,control,control_text=comparison_inputs(question,sentences,cited)
                    pairs.append((premise,question))
                    if len(control)==len(cited):
                        pairs.append((control_text,question))
        if include_probes:
            from refutation_alignment_contrasts import PROBES
            pairs.extend((premise,h) for _,premise,options in PROBES for h in options)
        unique=list(dict.fromkeys(pairs))
        self._results=dict(zip(unique,backend.score_many(unique),strict=True)) if unique else {}
        self.executed=len(unique)

    def score(self,premise,hypothesis):
        return self._results[(premise,hypothesis)]


def private_inputs(path, checksum):
    packet = pinned_json(path,checksum)
    receipt = pinned_json(HERE/"receipts"/(PREVIOUS+".json"),PREVIOUS)
    require(stable_digest(packet["previous"])==receipt["caseLogSha256"],"Prior case log mismatch")
    ids = set().union(*(part.keys() for part in packet["previous"].values()))
    require(ids==set(packet["inputs"])==set(packet["expected"]),"Input packet omits or adds cases")
    repeats=packet["repeats"]
    require(repeats is None or ids==set(repeats["signals"]), "Repeat packet has different cases")
    for part in packet["previous"].values():
        for uid,case in part.items():
            question,_=packet["inputs"][uid]
            require(packet["expected"][uid]=={"sourceSha256":case["sourceSha256"],
                    "questionSha256":sha256(question.encode()).hexdigest()},"Packet identity mismatch")
    return packet["previous"],packet["inputs"],repeats


def write_artifact(directory,name,raw):
    target = directory/name
    if target.exists():
        require(target.read_bytes()==raw, f"Existing artifact differs: {name}")
        return
    with tempfile.NamedTemporaryFile(dir=directory,delete=False) as handle:
        temp=Path(handle.name)
        try:
            handle.write(raw)
            handle.flush()
            os.fsync(handle.fileno())
            os.link(temp,target)
        finally:
            temp.unlink(missing_ok=True)


def summarize(cases):
    target = {uid:c for uid,c in cases.items() if c["historicalVerdict"]=="REFUTED"}
    def counts(uids):
        items = list(uids)
        return {"total":len(items),"correct":sum(target[k]["gold"]=="REFUTED" for k in items),
                "false":sum(target[k]["gold"]!="REFUTED" for k in items),"ids":sorted(items)}
    return {
        "cases":len(cases),"historical":counts(target),"automatic":counts(k for k,c in target.items() if c["automatic"]),
        "repeatOnly":counts(k for k,c in target.items() if c["repeat"]["passes"])
            if any(c["repeat"]["available"] for c in target.values()) else None,
        "rawNliHigh":counts(k for k,c in target.items() if c["nli"].get("cited",{}).get("contradiction",0)>=0.80)
            if any(c["nli"]["calls"] for c in target.values()) else None,
        "sourceSensitiveNli":counts(k for k,c in target.items() if c["nli"]["passes"])
            if any(c["nli"]["status"]=="SCORED" for c in target.values()) else None,
        "jointReviewOnly":counts(k for k,c in target.items() if c["disposition"]=="MODEL_AND_REPEAT_REVIEW_CANDIDATE")
            if any(c["nli"]["status"]=="SCORED" and c["repeat"]["available"] for c in target.values()) else None,
        "opposedSubclaimReviewOnly":counts(k for k,c in target.items() if c["witness"].get("family")=="OPPOSED_SUBCLAUSE"),
        "reasons":dict(Counter(c["disposition"] for c in target.values())),
        "nliStates":dict(Counter(c["nli"]["status"] for c in target.values())),
        "newNliPairEvaluations":sum(c["nli"]["calls"] for c in target.values()),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode",choices=("summary","cases","record","export","inspect"))
    parser.add_argument("--archive",type=Path,default=Path(".hswm-local/semantic-repair-v2-20261115"))
    parser.add_argument("--quality",type=Path,default=Path(".hswm-local/judgment-quality-v2"))
    parser.add_argument("--repeats",type=Path,default=Path(".hswm-local/repeat-sampling-20261115"))
    parser.add_argument("--model-dir",type=Path,help="Verified, local NLI snapshot")
    parser.add_argument("--precision",choices=("qint8","fp32"),default="qint8")
    parser.add_argument("--input-cache",type=Path)
    parser.add_argument("--input-sha")
    parser.add_argument("--out",type=Path)
    parser.add_argument("--run-dir",type=Path,help="Previously exported run for inspect")
    parser.add_argument("--receipt-sha",help="Digest of the previously published run receipt")
    parser.add_argument("--case-id",help="Optional case within the verified exported run")
    args = parser.parse_args()
    if args.mode=="inspect":
        if not args.run_dir or not args.receipt_sha or args.model_dir or args.out:
            parser.error("inspect requires --run-dir and --receipt-sha, without inference options")
        record=pinned_json(args.run_dir/"receipt.json",args.receipt_sha)
        cases=json.loads((args.run_dir/"cases.json").read_bytes())
        require(stable_digest(cases)==record["caseLogSha256"],"Exported cases differ from receipt")
        result=record["cohorts"]
        if args.case_id:
            found=[case for part in cases.values() for uid,case in part.items() if uid==args.case_id]
            if len(found)!=1:
                parser.error("Case outside the exported cohort")
            result=found[0]
        print(json.dumps(result,sort_keys=True,indent=2))
        return
    if args.run_dir or args.receipt_sha or args.case_id:
        parser.error("--run-dir, --receipt-sha and --case-id are for inspect")
    model = None
    if args.model_dir:
        from refutation_nli_backend import OfflineNLI
        model = OfflineNLI(args.model_dir, precision=args.precision)
    if bool(args.input_cache)!=bool(args.input_sha) or (args.mode=="export")!=bool(args.out):
        parser.error("Provide both input cache and SHA. Only export requires --out.")
    if args.input_cache:
        cohorts,inputs,repeats=private_inputs(args.input_cache,args.input_sha)
    else:
        cohorts,inputs,expected=cohorts_with_sources(args.archive,args.quality)
        repeats=repeat_signals(args.repeats,expected)
    if model:
        model=BatchScores(model,cohorts,inputs,args.mode in ("record","export"))
    cases,conditions = evaluate(cohorts,inputs,repeats,model)
    summary = {k:summarize(v) for k,v in cases.items()}
    result = {"cohorts":summary,"newGenerativeCalls":0,"trainWrites":0,
              "precision":args.precision if model else None,
              "nliExecution":"LOCAL_ONNX" if model else "NOT_RUN"}
    if args.mode=="cases":
        result=cases
    elif args.mode in ("record","export"):
        from refutation_alignment_contrasts import probe
        from refutation_alignment_graph import write_turtle
        probes=probe(model,scored)
        turtle=write_turtle(cases).encode()
        public_conditions={"comparability":"NOT_RUN"}
        if conditions:
            public_conditions={k:conditions[k] for k in ("repeatPlanSha256","repeatSummarySha256","comparability")}
            public_conditions["seeds"]=[{k:v for k,v in item.items() if k in
                {"seed","planSha256","modelSha256","modelId","programsSha256","presentation","maxTokens"}}
                for item in conditions["seedRuns"]]
        pins = [p for p in HERE.glob("refutation_*.py") if p.name!="refutation_evidence_repair.py"]
        pins += [HERE/"refutation-alignment-shapes.ttl",HERE/"refutation-alignment-decisions.rq"]
        pins += list(HERE.glob("refutation-nli*lock*.json")) + list(HERE.glob("refutation_nli*.mjs"))
        if model and args.precision=="fp32":
            pins.append(HERE/"refutation-alignment-precision-20261201.md")
        result={**result,"priorReceipt":PREVIOUS,"caseLogSha256":stable_digest(cases),
                "inputPacketSha256":args.input_sha,"protocolSha256":sha256(PROTOCOL.read_bytes()).hexdigest(),
                "repeatConditions":public_conditions,"sourcePins":{p.name:sha256(p.read_bytes()).hexdigest() for p in pins},
                "graphSha256":sha256(turtle).hexdigest(),"probeResults":probes,
                "localForwardPasses":model.executed if model else 0,
                "nliPairEvaluationsIncludingProbes":sum(s["newNliPairEvaluations"] for s in summary.values())+probes["calls"]}
        if args.mode=="export":
            args.out.mkdir(mode=0o700,parents=True,exist_ok=True)
            def encoded(x):
                return (json.dumps(x,sort_keys=True,indent=2)+"\n").encode()
            for name,raw in (("cases.json",encoded(cases)),("summary.json",encoded(summary)),
                             ("evidence.ttl",turtle),("receipt.json",encoded(result))):
                write_artifact(args.out,name,raw)
            print("exported",args.out,"receipt",sha256(encoded(result)).hexdigest())
            return
    print(json.dumps(result,sort_keys=True,indent=2))


if __name__=="__main__":
    main()
