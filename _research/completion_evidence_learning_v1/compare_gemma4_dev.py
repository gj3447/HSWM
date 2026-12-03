"""Run a locked text-only Gemma 4 comparison using a verified loopback llama.cpp server."""

import argparse
import hashlib
import json
import re
import urllib.request
from pathlib import Path

from check_refutation_reach import COHORT, rows
from compare_open_nli import inputs
from prepare_refutation_transfer import write_once

MODEL_REV = "4b4a2c1d584be7264f87aac328a1bc739ce81b6c"
MODEL_SHA = "676c35070db6dbe52f93e9c864ee0fba4eddea94b9c875d9cb10daff453fbaee"
ENGINE = "b12939"
LABELS = {"S": "SUPPORTED", "R": "REFUTED", "U": "INSUFFICIENT"}
SYSTEM = "You verify a scientific claim using only the supplied abstract. Reply with exactly one label: S (supported), R (refuted), or U (insufficient evidence). Do not explain or output any other text."
GRAMMAR = 'root ::= "S" | "R" | "U"'
BUDGET = 4


def encode(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()


def api(url, route, data=None):
    body = None if data is None else json.dumps(data).encode()
    req = urllib.request.Request(url + route, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=300) as response:
        return json.load(response)


def ask(url, premise, claim, context):
    messages = [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": "ABSTRACT:\n" + premise + "\n\nCLAIM:\n" + claim + "\n\nLABEL:"},
    ]
    formatted = api(
        url, "/apply-template", {"messages": messages, "chat_template_kwargs": {"enable_thinking": False}}
    )["prompt"]
    tokens = api(url, "/tokenize", {"content": formatted, "add_special": False, "parse_special": True})[
        "tokens"
    ]
    if not tokens or not all(type(token) is int for token in tokens):
        raise ValueError("Bad tokenizer reply")
    info = {
        "promptTokens": len(tokens),
        "formattedPromptSha256": hashlib.sha256(formatted.encode()).hexdigest(),
    }
    if len(tokens) + BUDGET > context:
        return {**info, "prediction": "HOLD", "status": "CONTEXT_LIMIT"}
    answer = api(
        url,
        "/completion",
        {
            "prompt": tokens,
            "grammar": GRAMMAR,
            "temperature": 0,
            "n_predict": BUDGET,
            "seed": 20261203,
            "cache_prompt": True,
            "stream": False,
        },
    )
    label = answer["content"].strip()
    if answer.get("truncated"):
        return {**info, "prediction": "HOLD", "status": "TRUNCATED"}
    return {
        **info,
        "prediction": LABELS.get(label, "HOLD"),
        "status": "SCORED" if label in LABELS else "INVALID_OUTPUT",
        "generatedTokens": answer.get("tokens_predicted"),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("hydrated", type=Path)
    parser.add_argument("--url", default="http://127.0.0.1:8080")
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--model", required=True, type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r"http://127\.0\.0\.1:\d+", args.url):
        raise ValueError("Expected an isolated loopback server")
    with args.model.open("rb") as handle:
        if hashlib.file_digest(handle, "sha256").hexdigest() != MODEL_SHA:
            raise ValueError("Unexpected model file")
    props = api(args.url, "/props")
    if Path(props["model_path"]).resolve() != args.model.resolve():
        raise ValueError("Loopback endpoint is serving another model")
    context = min(4096, props["default_generation_settings"]["n_ctx"])
    protocol = {
        "modelRevision": MODEL_REV,
        "modelSha256": MODEL_SHA,
        "model": "google/gemma-4-E4B-it-qat-q4_0-gguf",
        "engineRelease": ENGINE,
        "grammar": GRAMMAR,
        "temperature": 0,
        "seed": 20261203,
        "contextLimit": context,
        "maxOutputTokens": BUDGET,
        "systemSha256": hashlib.sha256(SYSTEM.encode()).hexdigest(),
        "implementationSha256": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
    }
    run_id = hashlib.sha256(encode(protocol)).hexdigest()
    pins = {r["path"]: r for r in json.loads(COHORT.read_bytes())["files"]}
    ids = {x["id"] for x in rows(args.hydrated, "claims_dev.jsonl", pins)}
    batch = [(meta, pair) for meta, pair in inputs(args.hydrated) if int(meta["uid"].split("-")[1]) in ids]
    if len(batch) != 61 or len({m["uid"] for m, _ in batch}) != 61:
        raise ValueError("Unexpected dev cohort")
    journal = args.out.parent / (args.out.stem + "-rows") / run_id
    journal.mkdir(mode=0o700, parents=True, exist_ok=True)
    results = []
    for meta, (premise, claim) in batch:
        path = journal / (meta["uid"] + ".json")
        if path.exists():
            row = json.loads(path.read_bytes())
            if any(row.get(k) != v for k, v in meta.items()) or row.get("runId") != run_id:
                raise ValueError("Incompatible earlier partial result")
        else:
            row = {**meta, "runId": run_id, **ask(args.url, premise, claim, context)}
            write_once(path, encode(row))
        results.append(row)
    artifact = {
        "contract": "hswm-gemma4-dev61/v1",
        "configuration": protocol,
        "runId": run_id,
        "goldJoined": False,
        "rows": results,
    }
    write_once(args.out, encode(artifact))
    print(
        json.dumps(
            {
                "cases": len(results),
                "holds": sum(r["prediction"] == "HOLD" for r in results),
                "sha256": hashlib.sha256(args.out.read_bytes()).hexdigest(),
            }
        )
    )


if __name__ == "__main__":
    main()
