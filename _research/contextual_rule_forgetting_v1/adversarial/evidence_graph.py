"""Materialize the two sealed audits as one read-only evidence graph."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
from urllib.parse import quote

from rdflib import Graph, Literal, Namespace, RDF, URIRef
from rdflib.namespace import DCTERMS, PROV, RDFS

import verify
import verify_reviewer
from oracle import feb29

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SOURCE_REV = "8a8772e25e779ec83392dd15fbb6d61c6d4d088b"
CONTROL_REV = "153edadf64f1ec6dc03dcd8870c1c189be0bc56e"
REPO = "https://github.com/gj3447/HSWM"
A = Namespace(verify.NS)
R = Namespace(verify_reviewer.NS)
W = Namespace("urn:hswm:activation-history:")
ARTIFACTS = {
    "receipt.jsonld": "55d21834afaabc07a0fca7765d95ef17f535de5406b822cd087453f7c61ccee7",
    "reviewer-receipt.jsonld": "5154fd231714b82def7a1386cb6648c816eaafc6d8be3a19b46687fac49194a8",
}
ASSURANCE = "evidence/hswm_program_assurance_2026-12-10/8ca363df1bb43d1701060ef3dd6e6130cfed8550e7383f9c24fd4614644dc597.json"
BRIDGE = "evidence/hswm_map_bridge_2026-12-10/7ed5f30e1413d10424ecb472962516129d13cde23c3dd2844bc8a9db7b045c36.jsonld"


def pinned(path, sha):
    raw = path.read_bytes()
    verify.require(hashlib.sha256(raw).hexdigest() == sha, f"source bytes changed: {path.name}")
    return json.loads(raw)


def url(path, revision=SOURCE_REV):
    return URIRef(f"{REPO}/blob/{revision}/{path}")


def ident(*parts):
    return A["/".join(quote(str(p), safe="") for p in parts)]


def blob(sha):
    verify.require(verify.PIN.fullmatch(sha), "invalid content digest")
    return URIRef("urn:sha256:" + sha)


def put(g, subject, predicate, value):
    g.add((subject, predicate, value if isinstance(value, URIRef) else Literal(value)))


def node(g, subject, kind, fields):
    g.add((subject, RDF.type, kind))
    for p, v in fields.items():
        put(g, subject, p, v)
    return subject


def load_receipt(g, name):
    path = HERE / name
    data = pinned(path, ARTIFACTS[name])
    raw = data["observations"]
    if name == "receipt.jsonld":
        computed = verify.findings(verify.check(raw))
        checksum = data["observationsSha256"]
    else:
        computed = verify_reviewer.check(raw)
        checksum = data["rawSha256"]
    verify.require(computed == data["finding"] and verify.digest(raw) == checksum, "inner receipt mismatch")
    rid = URIRef(data["@id"])
    node(g, rid, A.AdversarialReceipt, {
        DCTERMS.source: url(path.relative_to(ROOT)), A.fileHash: blob(ARTIFACTS[name]),
        A.testedRevision: URIRef(f"{REPO}/commit/{raw['target']}"),
        A.preregisteredAt: URIRef(f"{REPO}/commit/{raw['protocol']}"),
        A.scope: "ISOLATED_NATIVE_DETERMINISTIC",
    })
    if "independence" in data:
        put(g, rid, A.independence, data["independence"])
    if name == "reviewer-receipt.jsonld":
        g.add((rid, RDF.type, R.AdversarialReceipt))
    return data, raw, rid


def comparison(g, group, receipt, pointer, mode, rows):
    """A comparison owns ordered pairs. Trace IDs stay native; inclusion role and score belong to a slot."""
    node(g, group, A.Comparison, {PROV.wasDerivedFrom: receipt, A.jsonPointer: pointer, A.mode: mode})
    lookup = {}
    for row in rows:
        year = row["year"]
        pair = URIRef(f"{group}/pair/{year}")
        node(g, pair, A.Pair, {A.year: year, A.label: row["expected"], A.oracleLabel: feb29(year)})
        put(g, group, A.pair, pair)
        scores, oracle_scores = {}, {}
        for ordinal, trial in enumerate(row["trials"], start=1):
            arm = trial["arm"]
            role = A.Included if arm in ("include", "legacy") else A.Excluded
            value = trial["value"] if "value" in trial else trial["bit"]
            score = int(value == row["expected"])
            if "score" in trial:
                verify.require(trial["score"] == score, "declared score differs from output")
            trace = node(g, blob(trial["trace"]), W.Execution, {W.candidate: arm, W.prediction: value})
            if "parent" in trial:
                put(g, trace, A.parentContent, blob(trial["parent"]))
            slot = node(g, URIRef(f"{pair}/slot/{ordinal}"), A.Exposure, {
                A.ordinal: ordinal, A.role: role, A.trace: trace, A.score: score,
                A.oracleScore: int(value == feb29(year)),
            })
            put(g, pair, A.slot, slot)
            scores[role] = score
            oracle_scores[role] = int(value == feb29(year))
        put(g, pair, A.disagrees, len({t.get("bit", t.get("value")) for t in row["trials"]}) == 2)
        if mode == "complement":
            put(g, pair, W.pairDelta, scores[A.Included] - scores[A.Excluded])
            put(g, pair, A.oracleDelta, oracle_scores[A.Included] - oracle_scores[A.Excluded])
        lookup[year] = pair
    return lookup


def project_primary(g):
    data, raw, receipt = load_receipt(g, "receipt.jsonld")
    for f in data["finding"]:
        node(g, URIRef(f["@id"]), A.Finding, {
            A.claim: Literal(f["claim"], lang="ko"), A.decision: f["decision"], PROV.wasDerivedFrom: receipt,
        })
        put(g, receipt, A.finding, URIRef(f["@id"]))
    intervention = URIRef("urn:hswm:rule-forgetting-study:arm-intervention")
    put(g,A.credit,A.distinguishedFrom,intervention)
    put(g,intervention,RDFS.seeAlso,url((HERE.parent/"evidence.ttl").relative_to(ROOT)))

    for env, run in raw["worlds"].items():
        group = ident("world", env)
        comparison(g, group, receipt, f"/observations/worlds/{env}/test", "complement", run["test"])
        put(g, A.credit, A.evidence, group)
        put(g, group, A.environment, env)
        put(g, group, W.mean, run["train"]["mean"])
        put(g, group, A.statistics, blob(run["train"]["statisticsHash"]))
        for i, (year, bit, score, trace) in enumerate(zip(raw["trainYears"], run["train"]["sequence"],
                run["train"]["rewards"], run["train"]["trace"], strict=True), start=1):
            put(g, group, A.trainingExecution, node(g, blob(trace), W.Execution, {
                A.ordinal:i, A.year:year, W.prediction:bit, W.reward:score, W.candidate:run["train"]["chosen"]}))

    for key, rows in raw["placebo"].items():
        env, mode = key.split("/")
        group = ident("placebo", env, mode)
        comparison(g, group, receipt, "/observations/placebo/" + key.replace("/", "~1"), mode, rows)
        put(g, group, A.environment, env)
        put(g, A.order, A.evidence, group)
    for finding, key in [(A.oracle, "falseLabels"), (A.exception, "rare")]:
        group = ident("comparison", key)
        pairs = comparison(g, group, receipt, "/observations/"+key, "complement", raw[key])
        put(g, finding, A.evidence, group)
        if key == "rare":
            put(g, group, A.protectedPair, pairs[3200])

    for supplied, run in raw["labels"].items():
        subject = node(g, ident("context",supplied), A.ContextTrial, {PROV.wasDerivedFrom:receipt,
            A.jsonPointer:"/observations/labels/"+supplied, A.actualContext:"modern", A.suppliedContext:supplied,
            A.unknownIdOutcome:run["unregistered"], A.archiveHeldCorrect:run["archiveHeldCorrect"],
            A.archiveLegacyMean:run["archive"]["means"]["legacy"], A.archiveChoice:run["archive"]["arm"],
            A.modernLegacyMean:run["modern"]["means"]["legacy"], A.modernChoice:run["modern"]["arm"]})
        put(g, A.context, A.evidence, subject)
        for i, u in enumerate(run["updates"],1):
            put(g, subject, A.update, node(g,blob(u["feedback"]),W.Feedback,{
                A.ordinal:i,W.candidate:u["arm"],W.reward:u["reward"]}))

    for schedule, run in raw["recovery"].items():
        training = run["training"]
        subject = node(g, ident("recovery",schedule), A.RecoveryRun, {PROV.wasDerivedFrom:receipt,
            A.jsonPointer:"/observations/recovery/"+schedule, A.schedule:schedule, A.endRevision:training["rev"],
            A.returnStatus:"CENSORED" if training["firstLegacy"] is None else "OBSERVED"})
        if training["firstLegacy"] is not None:
            put(g,subject,A.firstReturn,training["firstLegacy"])
        put(g,A["return"],A.evidence,subject)
        for i, r in enumerate(training["rounds"],1):
            step = node(g, URIRef(f"{subject}/round/{i}"), A.Round, {A.ordinal:i,
                W.revision:r["rev"], A.nextChoice:r["next"]["arm"],
                A.legacyMean:r["next"]["means"]["legacy"], A.currentMean:r["next"]["means"]["current"]})
            put(g,subject,A.round,step)
            for j, t in enumerate(r["actions"],1):
                put(g,step,A.action,node(g,blob(t["trace"]),W.Execution,{
                    A.ordinal:j,W.candidate:t["arm"],W.reward:t["score"]}))
        for i,t in enumerate(run["test"],1):
            put(g,subject,A.holdout,node(g,blob(t["trace"]),W.Execution,{
                A.ordinal:i,W.candidate:t["arm"],W.reward:t["score"]}))


def project_reviewer(g):
    data, raw, receipt = load_receipt(g, "reviewer-receipt.jsonld")
    put(g, receipt, A.canonicalWrites, raw["canonicalWritesDuringReviews"])
    controls = {}
    for env, rows in raw["runs"].items():
        design = node(g,ident("review-environment",env),A.EnvironmentDesign,{
            A.environment:env, A.sameAtFixedSlot:env!="protected",
            A.intervention:{"stable":"UNCHANGED_RESPONSE", "first-wins":"ONLY_FIRST_CORRECT",
                            "second-wins":"ONLY_SECOND_CORRECT", "protected":"FRAME_DEPENDENT_PROTECTED_CASE"}[env],
            DCTERMS.source:url((HERE/"reviewer.mjs").relative_to(ROOT))})
        for mode in ("repeat","complement"):
            group = ident("reviewer-series",env,mode)
            controls[env,mode] = comparison(g,group,receipt,f"/observations/runs/{env}",mode,
                [{"year":r["year"],"expected":r["expected"],"trials":r[mode]} for r in rows])
            put(g,group,A.environment,env)
            put(g,group,A.design,design)
    for obs, d in zip(data["finding"],raw["decisions"],strict=True):
        env, variant = d["env"],d["variant"]
        observed, protocol, review = map(URIRef,(obs["@id"],d["protocol"],d["id"]))
        node(g,observed,R.ReviewObservation,{A.observedReview:review,A.environment:env,A.variant:variant,
            A.repeatControl:ident("reviewer-series",env,"repeat"), PROV.wasDerivedFrom:receipt})
        put(g,receipt,A.finding,observed)
        put(g,A.order if env != "protected" else A.exception,A.followUp,observed)
        node(g,review,W.RuleReview,{W.protocol:protocol,W.decision:d["decision"],W.reason:d["reason"],
            W.groups:d["groups"],W.completePairs:d["completePairs"],W.missingPairs:d["missingPairs"],
            W.delta:d["delta"],W["lower"]:d["lower"],W["upper"]:d["upper"],W.authority:"READ_ONLY_REVIEW"})
        node(g,protocol,W.RuleReviewProtocol,{A.preregisteredAt:URIRef(f"{REPO}/commit/{raw['protocol']}"),
            DCTERMS.source:url((HERE/"reviewer.mjs").relative_to(ROOT)), W.minimumEffect:0.05,
            W.method:URIRef("urn:hswm:rule-review:method:v1")})
        # The reviewer kept the first year protected in one preregistered roster;
        # the missing variant left the first year's execution pair out of the otherwise ordinary roster.
        for i,(year,pair) in enumerate(controls[env,"complement"].items()):
            event = json.dumps({"contextId":"modern","year":year}, separators=(",",":"))
            event_hash = verify.digest(event)  # native contextHash of the UTF-8 JSON event string
            case = node(g, URIRef(f"{protocol}:case:{event_hash}"), W.ReviewCase, {A.year:year,
                W.event:event, W.eventHash:blob(event_hash),
                W.group:"one-stream" if variant=="grouped" else f"year-{year}",
                W.protected:variant=="protected" and i==0})
            g.add((case, RDF.type, A.AuditProtocolCase))
            put(g,protocol,W.case,case)
            if variant=="missing" and i==0:
                put(g,review,W.missingCase,case)
            else:
                put(g,review,A.usedPair,pair)

    proposals = [
        ("balance-order", A.order, "실행 순서를 AB/BA로 균형화하고 순서에 따라 효과 방향이 유지되는지 확인한다."),
        ("repeat-gate", A.order, "같은 후보 반복의 불일치를 사전에 정한 보류 기준에 넣는다."),
    ]
    for key, finding, label in proposals:
        node(g,ident("proposal",key),A.Proposal,{A.addresses:finding,A.status:"PROPOSED",
            DCTERMS.description:Literal(label,lang="ko"),DCTERMS.source:url((HERE/"reviewer.md").relative_to(ROOT))})


def project_prior(g):
    # These receipts predate the new executions and remain separate assessment subjects.
    for path in (ASSURANCE, BRIDGE):
        src = ROOT/path
        d = pinned(src,src.stem)
        s = node(g,blob(src.stem),A.PriorAssessment,{DCTERMS.source:url(path),A.status:d["status"] if path==ASSURANCE else d["wGate"]})
        put(g,A["receipt-20261211"],A.referencesPrior,s)
        if path==ASSURANCE:
            put(g,s,A.integrationState,d["integrationState"])
            put(g,s,A.evidenceFiles,d["verifiedEvidenceFiles"])
            put(g,s,A.testedRevision,URIRef(f"{REPO}/commit/{d['subject']}"))
        else:
            for c in d["contrasts"]:
                if c["treatmentId"]=="learned-body-cue" and c["controlId"] in ("frozen-body-cue","fixed-lead-body-cue"):
                    put(g,s,A.contrast,node(g,ident("prior",c["controlId"]),A.TransferContrast,{
                        A.treatment:c["treatmentId"], A.control:c["controlId"], A.net:c["net"]}))


def link_retest(g):
    path = HERE.parent/"order-placebo.nt.gz"
    source = path.read_bytes()
    sha = hashlib.sha256(source).hexdigest()
    verify.require(sha=="edbd82cc313947f75d0e23a278db6a347e36cc0c1f6ea6bc0c7ce6b247db0a7c", "v2 control bytes changed")
    native = Graph().parse(data=gzip.decompress(source),format="nt")
    review, = native.subjects(RDF.type,W.RuleReview)
    observation = R["first-wins-ordinary"]
    previous = g.value(observation,A.observedReview)
    verify.require(previous is not None and previous != review, "expected distinct native decisions")
    g += native
    record = node(g,ident("retest","first-wins"),A.ReviewRetest,{
        A.comparedReview:previous, A.laterReview:review, A.environment:"first-wins",
        A.retestedDesign:ident("review-environment","first-wins"),
        DCTERMS.source:url(path.relative_to(ROOT),CONTROL_REV), A.fileHash:blob(sha),
        A.testedRevision:URIRef(f"{REPO}/commit/{CONTROL_REV}"),
    })
    for key in ("balance-order","repeat-gate"):
        put(g,ident("proposal",key),A.evaluatedIn,record)


def build():
    g=Graph()
    for prefix,ns in (("a", A),("w",W),("prov",PROV),("dct",DCTERMS)):
        g.bind(prefix,ns)
    project_primary(g)
    project_reviewer(g)
    project_prior(g)
    link_retest(g)
    return g


def packed(graph):
    # All projected identities are named. Sorting lossless N-Triples makes export deterministic.
    raw="".join(sorted(graph.serialize(format="nt").splitlines(keepends=True))).encode()
    return gzip.compress(raw,compresslevel=9,mtime=0)


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output",type=Path,help="새 .nt.gz 파일")
    args=parser.parse_args()
    data = packed(build())
    with args.output.open("xb") as dest:
        dest.write(data)
