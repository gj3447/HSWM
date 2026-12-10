"""Reconcile the three registered HSWM queries with the full map-retrieval receipt."""
import json
import subprocess
from pathlib import Path
from bundle import ROOT, SOURCE, build


def main():
    original=json.loads((ROOT/SOURCE).read_bytes())
    manifest=json.loads((ROOT/"ontology/workspace/HSWM_WORKSPACE.v1.json").read_bytes())
    entry=next(e for e in manifest["entries"] if e["id"]=="w-live")
    source=next(s for s in entry["additional_sources"] if s["id"]=="map-resolution")
    assert json.loads((ROOT/source["bundle"]).read_bytes())==build()
    cli=ROOT/"src/hswm/effect-runtime/bin/hswm-workspace"
    def invoke(*args):return json.loads(subprocess.check_output([cli,*args,"--checkout",ROOT],timeout=90))
    report=invoke("validate","w-live")
    assert report["conforms"] and report["worktreeBindingsMatch"]
    def query(name):
        return [{k:v["value"] for k,v in r.items() if v is not None} for r in invoke("query","w-live",name)["result"]]
    contrasts=query("map-effects");assert len(contrasts)==6
    assert {(r["treatment"],r["control"]):tuple(int(r[k]) for k in ("paired","gained","lost","same")) for r in contrasts}=={
        (r["treatment"],r["control"]):(64,r["gained"],r["lost"],r["same"]) for r in original["contrasts"]}
    costs={r["arm"]:r for r in query("map-cost")};assert len(costs)==6
    for total in original["totals"]:
        arm=total["condition"];r=costs[arm]
        assert (int(r["cases"]),int(r["complete"]),int(r["exact"]),int(r["documentComplete"]),int(r["bytes"]),float(r["f1"]))==(
            total["cases"],total["complete"],total["exact"],total["documentComplete"],total["readBytes"],total["macroF1"])
        if arm in original["nativeStarts"]:
            assert (int(r["wRevision"]),r["policy"])==(original["nativeStarts"][arm]["revision"],original["nativeStarts"][arm]["policySha256"])
    updates=query("map-learning")
    assert [(r["case"],r["route"],int(r["reward"]),int(r["before"]),int(r["after"]),r["oldPin"],r["newPin"],r["trace"],r["feedback"]) for r in updates]==[
        (u["caseId"],u["arm"],u["reward"],u["nextRevision"]-1,u["nextRevision"],u["prior"],u["successor"],u["traceSha256"],u["feedbackSha256"])
        for u in original["updates"]]
    for uid,entry_id in [("hswm-bhgman-son","bhgman"),("hswm-bhgman-spirit","bhgman"),
                         ("hswm-world-model-2026-10-26-c5","world-model"),("hswm-world-model-2026-10-26-c6","world-model")]:
        dest=invoke("follow","w-live","--source","map-resolution","--uid","sym:Concept:"+uid)["next"]
        assert dest["entry"]==entry_id
    print(json.dumps({"conditions":len(costs),"pairedContrasts":len(contrasts),"updates":len(updates),"bindings":report["bindingSummary"]}))


if __name__=="__main__":main()
