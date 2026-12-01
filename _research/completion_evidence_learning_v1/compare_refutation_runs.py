"""Publish and inspect matched refutation runs without distributing source text."""

import argparse
from hashlib import sha256
import json
from pathlib import Path


MODES = ("qint8", "fp32")
NS = "urn:hswm:refutation-alignment:v1:"
HERE = Path(__file__).parent


def digest(raw):
    return sha256(raw).hexdigest()


def check(ok,message):
    if not ok:
        raise ValueError(message)


def assemble(private_root):
    headers = set()
    graphs, runs = [], {}
    for mode in MODES:
        folder = private_root / ("paired-" + mode)
        receipt = (folder/"receipt.json").read_bytes()
        record = json.loads(receipt)
        cases = json.loads((folder/"cases.json").read_bytes())
        graph = (folder/"evidence.ttl").read_bytes()
        check(record["precision"]==mode and record["nliExecution"]=="LOCAL_ONNX","Wrong precision or execution")
        check(digest(graph)==record["graphSha256"],"Changed graph export")
        canonical=json.dumps(cases,sort_keys=True,separators=(",",":")).encode()
        check(digest(canonical)==record["caseLogSha256"],"Changed case log")
        check(len(cases["development"])==12 and len(cases["transfer"])==18,"Wrong cohort size")
        check(record["localForwardPasses"]==record["nliPairEvaluationsIncludingProbes"]==32,"Missing inference calls")
        check(digest((HERE/"receipts"/(digest(receipt)+".json")).read_bytes())==digest(receipt),"Missing receipt")
        identity=f"<{NS}experiment/{mode}>"
        lines=graph.decode().splitlines()
        headers.update(line for line in lines if line.startswith("@prefix"))
        body="\n".join(line for line in lines if not line.startswith("@prefix")).strip()
        graphs.append(f'{identity} a prov:Activity ; ra:precision "{mode}" ; ra:receiptSha256 "{digest(receipt)}" ; ra:graphSha256 "{digest(graph)}" ; ra:inputPacketSha256 "{record["inputPacketSha256"]}" .\n\n{identity} {{\n{body}\n}}')
        runs[mode]=(record,cases)
    a,x=runs["qint8"]; b,y=runs["fp32"]
    for key in ("inputPacketSha256","priorReceipt","protocolSha256","repeatConditions"):
        check(a[key]==b[key],"Incomparable run field: "+key)
    for cohort, rows in x.items():
        check(rows.keys()==y[cohort].keys(),"Case mismatch")
        for uid,row in rows.items():
            other=y[cohort][uid]
            for key in ("sourceSha256","gold","analysisTrace","judgeTrace","historicalVerdict","automatic","witness","repeat"):
                check(row.get(key)==other.get(key),"Case or historical witness changed")
            for key in ("sourceIndices","controlIndices","sourceBytes","controlBytes","status","calls"):
                check(row["nli"].get(key)==other["nli"].get(key),"Model input mismatch")
    return "\n".join(sorted(headers)) + "\n\n" + "\n\n".join(graphs) + "\n"


def inspect(path):
    from rdflib import Dataset, Graph, Namespace, RDF, URIRef
    from pyshacl import validate
    dataset=Dataset()
    dataset.parse(path,format="trig")
    ra=Namespace(NS)
    shapes=Graph().parse(HERE/"refutation-alignment-shapes.ttl",format="turtle")
    query=(HERE/"refutation-alignment-precision.rq").read_text()
    for mode in MODES:
        snapshot=dataset.graph(URIRef(NS+"experiment/"+mode))
        check(len(set(snapshot.subjects(RDF.type,ra.Case)))==30,"Missing cases: "+mode)
        conformed, _, explanation=validate(snapshot,shacl_graph=shapes)
        check(conformed,explanation)
    rows=list(dataset.query(query))
    check(len(rows)==14,"Expected the seven judged refutations in both named graphs")
    return [{k:str(v) for k,v in row.asdict().items()} for row in rows]


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    commands=parser.add_subparsers(dest="mode",required=True)
    commands.add_parser("build").add_argument("private_root",type=Path)
    commands.add_parser("check").add_argument("snapshot",type=Path)
    args=parser.parse_args()
    if args.mode=="build":
        print(assemble(args.private_root),end="")
    else:
        print(json.dumps(inspect(args.snapshot),indent=2))
