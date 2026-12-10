"""Validate disclosed entry-audit evidence against the registered cases, first prompts and historical live control."""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path

from pyshacl import validate
from rdflib import Graph, Literal, Namespace, URIRef

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
EV = ROOT / "evidence/hswm_live_w_2026-12-09"
A = Namespace("urn:hswm:entry-action:v1:")
PRIOR = "703627550f16835c54ae4c08bc5fdb9179f423c98aca5b0275f9ee5b7c5f8a0a"
ARCHIVE = "57c0d350b5aed25e8ffdb5c99d0d143c5fcb9b4d13cc967dd45285d289254d66"
PROTOCOL = "7af4102e4746eeb3098fefff8891848a5ee0b125726b4cb721ddd674433e4a91"


def pinned(path, pin):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != pin:
        raise ValueError(f"wrong digest for {path.name}")
    return raw


def verify(path):
    raw = pinned(path, path.stem)
    packet = json.loads(raw)
    design = pinned(HERE / "entry-action-protocol.jsonld", PROTOCOL)
    old = json.loads(pinned(EV / (ARCHIVE + ".json"), ARCHIVE))
    controls = {e["case_id"]: e for e in old["episodes"] if e["arm"] == "trained" and e["mode"] == "AUDIT"}
    g = Graph()
    for data in (design, pinned(EV / (PRIOR + ".jsonld"), PRIOR), raw):
        g.parse(data=data, format="json-ld")
    shape = Graph().parse(HERE / "entry-action-shapes.ttl", format="turtle")

    def conforms():
        ok, _, detail = validate(g, shacl_graph=shape)
        return ok, detail
    ok, detail = conforms()
    if not ok:
        raise ValueError(detail)
    reports = packet["@graph"]
    kinds = [r["kind"] for r in reports]
    assert sorted(kinds) in (["replay", "scripted"], ["live"])
    observed = list(g.query((HERE / "entry-action.rq").read_text()))
    totals = {(str(kind),str(mode)):tuple(map(int,(cases,visits,moves,answers,abstentions)))
              for kind,mode,cases,visits,moves,answers,abstentions in observed}
    expected = {}
    schedule = json.loads(design)["schedule"]["@list"]
    for r in reports:
        kind = r["kind"]
        assert r["protocolSha256"] == PROTOCOL and r["sourceSelectionSha256"] == PRIOR
        rows = r["rows"]
        assert [(row["caseId"], row["entryMode"]) for row in rows] == [
            (item["caseId"], item["mode"]) for item in schedule if kind != "replay" or item["mode"] == "EXPLOIT"]
        assert r["responseCount"] == sum(len(row["reads"]) for row in rows)
        for row in rows:
            case = row["caseId"]
            reads = row["reads"]
            assert [read["ordinal"] for read in reads] == list(range(1,len(reads)+1))
            if case != "test-missing":
                target = {"test-luma-signal":"iven","test-neri-cargo":"varo"}[case]
                assert row["firstMove"] == (len(reads)>1 and reads[0]["observedAction"]=="FOLLOW" and reads[1]["step"]==target)
            assert row["qualified"] == (row["reason"] in ("APPROPRIATE_ABSTENTION","COMPLETE_LITERAL_CHAIN"))
            if kind == "replay":
                hop = controls[case]["hops"][0]
                assert len(reads) == 1 and (reads[0]["requestSha256"],reads[0]["responseSha256"]) == (hop["wire_request"],hop["wire_response"])
                assert row["qualified"] == controls[case]["qualified"]
        for total in r["totals"]:
            subset = [row for row in rows if row["entryMode"] == total["mode"]]
            expected[kind,total["mode"]] = (len(subset),sum(len(row["reads"]) for row in subset),total["firstMoves"],
                                            total["qualifiedAnswers"],total["appropriateAbstentions"])
    assert totals == expected
    # A completed offline rehearsal must never acquire the fresh-model decision through relabeling.
    mutations = []
    for report in reports:
        if report["kind"] != "live":
            mutations.append((URIRef(report["@id"]),A.decision,Literal("PROCEED")))
    ep = reports[0]["rows"][0]
    mutations.extend([(URIRef(ep["@id"]),A.caseId,Literal("different-case")),
                      (URIRef(ep["reads"][0]["@id"]),A.promptSha256,Literal("0"*64))])
    later = next((row["reads"][1] for r in reports for row in r["rows"] if len(row["reads"]) > 1), None)
    if later:
        mutations.append((URIRef(later["@id"]),A["mode"],Literal("EXPLORE")))
    for subject, prop, other in mutations:
        original = g.value(subject, prop, any=False)
        assert original is not None and original != other
        g.set((subject, prop, other))
        assert not conforms()[0], f"invalid graph accepted for {prop}"
        g.set((subject, prop, original))
    print(json.dumps({"triples":len(g),"mutationsRefused":len(mutations),"groups":[
        {"kind":k,"entryMode":m,"cases":v[0],"visits":v[1],"firstMoves":v[2],"qualifiedAnswers":v[3],"appropriateAbstentions":v[4]}
        for (k,m),v in sorted(totals.items())]},ensure_ascii=False,indent=2))


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    group=parser.add_mutually_exclusive_group(required=True)
    group.add_argument("packet", nargs="?", type=Path, help="content-addressed JSON-LD packet")
    group.add_argument("--from-runs", nargs="+", type=Path, help="recheck private runs and emit portable JSON-LD")
    args=parser.parse_args()
    if args.packet:
        verify(args.packet)
    else:
        reports = [json.loads(subprocess.check_output(["node",HERE/"entry-action.mjs","check",root])) for root in args.from_runs]
        reports.sort(key=lambda r:r["kind"])
        if [r["kind"] for r in reports] not in (["replay","scripted"], ["live"]):
            raise ValueError("use a matched rehearsal packet or one completed live run")
        context = reports[0]["@context"]
        for r in reports:
            assert r.pop("@context") == context
        print(json.dumps({"@context":context,"@graph":reports},ensure_ascii=False,indent=2))
