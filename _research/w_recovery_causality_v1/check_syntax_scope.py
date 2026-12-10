"""Independently verify source locations, context gates, paired forecasts and optional original native stores."""
import argparse
import copy
import json
from pathlib import Path
import subprocess
import tempfile

from check_lower_goal import js_hash,verify_native_read
from lower_goal import BRANCHES, GOALS, HERE, ROOT
from lower_goal_results import GATES,proof_for_training
from syntax_goal import evaluate,need
from syntax_scope import DIR, FRESH, LOWER_PIN, MODES, pinned, population
from syntax_scope_bundle import BUNDLE,PIN,project
from syntax_scope_results import all_scores

# Use parent links rather than the execution encoder's inherited context. The underlying TS parser is shared.
EXAMINE = r"""
import fs from 'node:fs';
import ts from './node_modules/typescript/lib/typescript.js';
if (ts.version!=='5.9.3') throw Error('parser version');
const output=JSON.parse(fs.readFileSync(0,'utf8')).map(text=>{
  const file=ts.createSourceFile('source.js',text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
  const stack=[file],sites=[];
  while(stack.length) {
    const n=stack.pop();const children=[];ts.forEachChild(n,c=>{children.push(c)});stack.push(...children.reverse());
    const cue=ts.isImportDeclaration(n)?'import':(ts.isExportDeclaration(n)||ts.isExportAssignment(n)||
      n.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword))?'export':ts.isReturnStatement(n)?'return':null;
    if (!cue) continue;
    let returnScope='source';
    for (let child=n,p=n.parent;p;child=p,p=p.parent) {
      if (ts.isClassStaticBlockDeclaration(p)){returnScope='class-static';break}
      if (ts.isFunctionLike(p)&&p.body===child){returnScope='function';break}
    }
    sites.push({cue,kind:ts.SyntaxKind[n.kind],parent:ts.SyntaxKind[n.parent.kind],topLevel:n.parent===file,
      returnScope,start:n.getStart(file),end:n.getEnd()});
  }
  return {sites,lex:[/^\s*export\s/mu,/^\s*import\s/mu,/^\s*return\s/mu].map(r=>r.test(text))};
});
console.log(JSON.stringify(output));
"""


def collect(cache,fetch):
    prior,rows,raw=population(cache,fetch)
    need(subprocess.check_output(["node","--version"],text=True).strip()=="v24.20.0","Checker Node version mismatch")
    analysis=json.loads(subprocess.check_output(["node","--input-type=module","-e",EXAMINE],input=json.dumps(
        [raw[r["sha"]].decode("utf8") for r in rows]).encode(),cwd=ROOT/"src/hswm/effect-runtime",timeout=30))
    evidence={}
    for r,a in zip(rows,analysis,strict=True):
        need(r["sha"] not in evidence,"Duplicate source")
        evidence[r["sha"]]=(r,a,{g:evaluate("node",raw[r["sha"]],g) for g in GOALS})
    return prior,evidence


def gates(a,goal,mode):
    module=goal=="module"
    if mode=="requested":
        e,i,r=a["lex"];return [int(e and not module),int(i and not module),int(r and module)]
    scoped=mode=="scoped"
    def rejects(s):
        if s["cue"] in ("export","import"):return not module or (scoped and not s["topLevel"])
        return (s["returnScope"]=="class-static" or (module and s["returnScope"]=="source")) if scoped else module
    return [int(any(s["cue"]==name and rejects(s) for s in a["sites"])) for name in ("export","import","return")]


def reconcile(d,prior,sources):
    cases=d["sourcesEvaluated"]
    need(d["exactArchive"] and d["workerSha256"]==prior["workerSha256"] and d["historicalBuild"]==prior["sourcePins"],"Engine or archive mismatch")
    for b in BRANCHES:need(d["policies"][b]=={k:v for k,v in prior["policies"][b].items() if k not in ("encoder","armObservations")},"Different learned policy")
    need(set(sources)=={c["sha"] for c in cases} and len(cases)==32 and len({c["sha"] for c in cases if not c["previous"]})==12,"Cohort mismatch")
    seen=set();ids=set()
    previous={(r["sha"],r["goal"],r["branch"]):r for r in prior["reads"] if r["mode"]=="requested"}
    for c in cases:
        sha=c["sha"];r,a,truth=sources[sha]
        need((c["group"],c["path"],c["assigned"],c["previous"],c["sites"])==(r["group"],r["path"],r["assigned"],r["previous"],a["sites"])
             and all(c[g]==truth[g] for g in GOALS) and (r["recordedExit"]==0)==truth[c["assigned"]],"Scope witness or source label differs")
        by={(e["mode"],e["goal"]):e for e in c["conditions"]}
        need(len(by)==len(c["conditions"])==6,"Duplicated goal or encoding")
        for mode in MODES:
            for g in GOALS:
                item=by[mode,g];bits=gates(a,g,mode)
                packet=dict(sourceSha256=sha,requestedGoal=g,assignedGoal=c["assigned"],**dict(zip(GATES,bits,strict=True)))
                need(item["gates"]==bits and item["event"]==js_hash(json.dumps(packet,ensure_ascii=False,separators=(",",":"))),
                     "Presented runtime inputs or source positions differ")
                for branch in BRANCHES:
                    o=item[branch];chosen=o["chosen"]
                    need(chosen in ("ab","ac","bc") and o["pass"]==(not any(bits["abc".index(k)] for k in chosen)),
                         "Forecast does not satisfy the original selected clauses")
                    need(o["trace"] not in seen and o["executionId"] not in ids,"Reused forecast")
                    seen.add(o["trace"]);ids.add(o["executionId"])
                    if c["previous"] and mode=="requested":
                        old=previous[sha,g,branch]
                        need((o["pass"],chosen)==(old["prediction"],old["chosen"]),"Previous goal-only result differs")
    need(len(ids)==d["actualLowerCalls"]==384 and d["syntaxChecks"]==64 and d["freshWorkers"]==12 and
         d["newModelCalls"]==d["newPolicyAdmissions"]==d["sharedWrites"]==0,"Count or claim differs")
    scores,contrasts,gate=all_scores(cases)
    need(scores==d["scores"] and contrasts==d["contrasts"] and all(d["criterion"][k]==v for k,v in gate.items()),"Decision or contrast differs")


def raw_check(d,prior,handoff,reports):
    spec=json.loads((handoff/"actors.json").read_bytes());sites=json.loads((reports/"sites.json").read_bytes())
    files=d["sourcesEvaluated"];need(sites==[r["sites"] for r in files],"Raw sites differ")
    pids=set();parents=set()
    for b in BRANCHES:
        info=spec["lower"][b];root=handoff/"journals"/info["directory"]
        def read(sha):return pinned(root/"objects"/sha,sha)
        policy=read(d["policies"][b]["contentSha256"])
        journal=pinned(root/"journal-objects"/info["head"],info["head"])
        binding=next(v for v in journal["writeBindings"] if v["key"]==info["policyKey"])
        need(binding["payload"]["sha256"]==d["policies"][b]["contentSha256"] and proof_for_training(read,info,policy)==prior["training"],
             "Archived feedback or policy changed")
        for mode in MODES:
            for g in GOALS:
                report=json.loads((reports/(mode+"-"+g+"-"+b+".json")).read_bytes());pids.add(report["pid"]);parents.add(report["parentPid"])
                for c,row in zip(files,report["rows"],strict=True):
                    e=next(s for s in c["conditions"] if s["mode"]==mode and s["goal"]==g)
                    public=e[b]
                    obs=dict(sha=c["sha"],trace=public["trace"],request=public["request"],response=row["responseSha256"],
                             wire=row["wireRequest"],wireReply=row["wireResponse"],event=e["event"],head=info["head"],policy=binding["payload"]["sha256"],
                             execution=public["executionId"],plan=row["planSha256"],chosen=public["chosen"],prediction=public["pass"])
                    verify_native_read(read,info,policy,row,obs,g,report["pid"])
    need(len(pids)==12 and len(parents)==1 and parents.isdisjoint(pids),"Missing raw process witnesses")


def graph_check(data):
    need(json.loads((ROOT/BUNDLE).read_bytes())==project(),"Workspace projection differs")
    def query(q):
        result=json.loads(subprocess.check_output([ROOT/"src/hswm/effect-runtime/bin/hswm-workspace","query","w-syntax",q,"--checkout",ROOT],timeout=90))
        return [{k:v["value"] for k,v in r.items()} for r in result["result"]]
    scores=query("scope-scores");metrics=("files","commonjs","module","both")
    expected={(r["cohort"],r["mode"],r["rule"]):tuple(r[k] for k in metrics) for r in data["scores"] if r["rule"]!="available"}
    need(len(scores)==len(expected)==54 and {(s["cohort"],s["mode"],s["rule"]):tuple(int(s[k]) for k in metrics) for s in scores}==expected,
         "Wrong delegate or direct-rule scores")
    pairs=query("scope-coverage")
    def totals(name,mode):return next(r["both"] for r in data["scores"] if (r["cohort"],r["mode"],r["rule"])==(name,mode,"available"))
    before={(r["cohort"],r["control"]):(r["gained"],r["lost"],totals(r["cohort"],"scoped"),totals(r["cohort"],r["control"]))
            for r in data["contrasts"] if r["rule"]=="available"}
    need(len(pairs)==12 and {(r["cohort"],r["control"]):tuple(int(r[k]) for k in ("gained","lost","scopedBoth","controlBoth"))
                            for r in pairs}==before,"Wrong paired availability")
    gate,=query("scope-decision");criteria=data["criterion"]
    need(int(gate["files"])==12 and (gate["scopeDecision"]=="SUPPORTED")==criteria["scopeSupported"] and
         (gate["weightDecision"]=="SUPPORTED")==criteria["learnedAdvantage"],"Wrong criterion or population")
    with tempfile.TemporaryDirectory() as tmp:
        p=Path(tmp)/"fixture.json"
        for field in ("binding_mode","source_sha256","commonjs_bias_trace"):
            bad=project();read=next(n["properties"] for n in bad["nodes"] if n["properties"]["standard_graph_role"]=="SCOPE_READ")
            read[field]={"binding_mode":"other","source_sha256":"0"*64,"commonjs_bias_trace":read["module_bias_trace"]}[field]
            p.write_text(json.dumps(bad))
            r=subprocess.run([ROOT/"src/hswm/effect-runtime/bin/hswm-kg-bundle","validate","--source","scope="+str(p),"--profile","v2",
                             "--shapes",ROOT/"ontology/queries/hswm_w_syntax_2026-12-09/scope-shapes.ttl"],capture_output=True,timeout=60)
            need(r.returncode==1 and not json.loads(r.stdout)["conforms"],"SHACL accepted "+field)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--cache",type=Path,required=True);p.add_argument("--fetch",action="store_true")
    p.add_argument("--private-root",type=Path);a=p.parse_args()
    data=pinned(DIR/(PIN+".jsonld"),PIN);previous,sources=collect(a.cache,a.fetch);reconcile(data,previous,sources)
    for failure in ("partition","feature","forecast","trace","span","decision"):
        bad=copy.deepcopy(data)
        c=next(c for c in bad["sourcesEvaluated"] if c["sites"])
        first=c["conditions"][0]
        if failure=="partition":c["previous"]=not c["previous"]
        elif failure=="feature":first["gates"][0]^=1
        elif failure=="forecast":first["bias"]["pass"]=not first["bias"]["pass"]
        elif failure=="trace":first["bias"]["trace"]=first["contextual"]["trace"]
        elif failure=="span":c["sites"][0]["start"]+=1
        else:bad["criterion"]["learnedAdvantage"]=not bad["criterion"]["learnedAdvantage"]
        try:reconcile(bad,previous,sources)
        except ValueError:continue
        raise ValueError("Accepted mutation "+failure)
    if a.private_root:raw_check(data,previous,a.private_root/"handoff",a.private_root/"reports")
    graph_check(data)
    print("구문 범위·원문 32개·실제 하위 실행 384회·짝대조 48개 확인. 영수증 오류 6종·SHACL 오류 3종 거부.")
