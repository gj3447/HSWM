"""Verify native projections against the linked JSON-LD case parts and pinned prior W revisions."""
import json
import subprocess
from bundle import ROOT,SOURCE,build
from verify import packet,summary


def main():
    root,cases,_,parts=packet(ROOT/SOURCE);obs=summary(root,cases)
    manifest=json.loads((ROOT/"ontology/workspace/HSWM_WORKSPACE.v1.json").read_bytes())
    entry=next(e for e in manifest["entries"] if e["id"]=="w-live")
    extra=next(s for s in entry["additional_sources"] if s["id"]=="map-bridge")
    assert json.loads((ROOT/extra["bundle"]).read_bytes())==build()
    cli=ROOT/"src/hswm/effect-runtime/bin/hswm-workspace"
    def invoke(*args):return json.loads(subprocess.check_output([cli,*args,"--checkout",ROOT],timeout=120))
    report=invoke("validate","w-live")
    assert report["conforms"] and report["worktreeBindingsMatch"]
    def query(name):
        return [{k:v["value"] for k,v in row.items() if v is not None} for row in invoke("query","w-live",name)["result"]]
    contrasts=query("bridge-effects")
    assert len(contrasts)==14 and {(r["treatment"],r["control"]):tuple(int(r[k]) for k in ("paired","gained","lost","same")) for r in contrasts}=={
        (c["treatmentId"],c["controlId"]):(128,c["gained"],c["lost"],c["same"]) for c in root["contrasts"]}
    rows=query("bridge-results");totals={r["policy"]+"-"+r["cue"]:r for r in rows}
    assert len(rows)==len(totals)==12
    for c in root["conditions"]:
        r=totals[c["condition"]]
        assert tuple(int(r[k]) for k in ("cases","firstRelevant","documents","complete","exact","changed","bytes"))==tuple(
            c[k] for k in ("cases","firstRelevant","docComplete","complete","exact","changedSecond","readBytes"))
        if c["policy"]!="fixed-lead":
            pin=root["priorPolicies"][c["policy"]]
            assert (int(r["wRevision"]),r["wPin"])==(pin["revision"],pin["policySha256"])
    witnesses=query("bridge-cues");by_id={r["caseId"]:r for r in witnesses}
    assert len(witnesses)==len(by_id)==128
    for case in cases:
        cid=case["caseId"];r=by_id[cid];static,_=obs[cid,"fixed-lead-static"];after,proof=obs[cid,"fixed-lead-body-cue"]
        d=proof["decision"];w=d["witness"]
        assert (int(r["first"]),int(r["before"]),int(r["after"]),r["reason"],r["priorHit"]=="true",r["nextHit"]=="true")==(
            proof["first"],d["baselineSecond"],d["second"],d["reason"],static["complete"],after["complete"])
        assert r["source"]==case["sourceSha256"]["@list"][proof["first"]]
        if w:assert (int(r["sentence"]),int(r["start"]),int(r["end"]),r["fragment"])==(w["sentence"],w["startByte"],w["endByte"],w["fragmentSha256"])
        else:assert "fragment" not in r
    # Each selectable case returns a complete hash-bound part within the normal CLI response budget.
    import hashlib
    for pin in sorted(set(parts.values())):
        cid=next(i for i in by_id if parts[i]==pin)
        read=invoke("read","w-live","--source","map-bridge","--uid","sym:Concept:hswm-map-bridge-"+cid,"--max-bytes","1048576")
        assert read["complete"] and read["source"]["sha256"]==hashlib.sha256(read["text"].encode()).hexdigest()==pin
    print(json.dumps({"conditions":len(rows),"contrasts":len(contrasts),"witnesses":len(witnesses),"partsOpened":len(set(parts.values())),
                      "bindings":report["bindingSummary"]}))


if __name__=="__main__":main()
