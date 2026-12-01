"""Local 3-way NLI adapter backed by a public ONNX artifact."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from typing import Final


_EXPECTED_LABELS: Final = {"0": "contradiction", "1": "entailment", "2": "neutral"}
_COMMON_FILES: Final = (
    "config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "special_tokens_map.json",
    "spm.model",
)
_PRECISION_FILES: Final = {
    "qint8": "onnx/model_qint8_avx512.onnx",
    "fp32": "onnx/model.onnx",
}
_NODE_BRIDGE: Final = r"""
const fs = require('node:fs');
const path = require('node:path');
const ort = require(process.argv[1]);
const { AutoTokenizer } = require(process.argv[2]);
const modelDir = process.argv[3];
const maxLength = Number(process.argv[4]);
const modelPath = process.argv[5];
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const pairs = input.pairs;
if (!Array.isArray(pairs) || pairs.length === 0 || pairs.length > 64 || pairs.some((pair) => !pair || typeof pair.premise !== 'string' || typeof pair.hypothesis !== 'string')) {
  throw new Error('stdin must contain 1..64 premise/hypothesis pairs');
}

const softmax = (values) => {
  const maximum = Math.max(...values);
  const weights = values.map((value) => Math.exp(value - maximum));
  const total = weights.reduce((sum, value) => sum + value, 0);
  return weights.map((weight) => weight / total);
};

(async () => {
  const config = JSON.parse(fs.readFileSync(path.join(modelDir, 'config.json'), 'utf8'));
  const labels = Object.fromEntries(Object.entries(config.id2label).map(([id, label]) => [String(id), String(label).toLowerCase()]));
  const expected = { '0': 'contradiction', '1': 'entailment', '2': 'neutral' };
  if (JSON.stringify(labels) !== JSON.stringify(expected)) {
    throw new Error('label mapping differs: ' + JSON.stringify(labels));
  }
  const tokenizer = await AutoTokenizer.from_pretrained(modelDir, { local_files_only: true });
  const specialTokens = JSON.parse(fs.readFileSync(path.join(modelDir, 'special_tokens_map.json'), 'utf8'));
  const separatorToken = typeof specialTokens.sep_token === 'string' ? specialTokens.sep_token : specialTokens.sep_token.content;
  const separatorEncoding = await tokenizer(separatorToken, { add_special_tokens: false, padding: false });
  if (separatorEncoding.input_ids.dims.at(-1) !== 1) {
    throw new Error('separator token does not have one tokenizer ID');
  }
  const separator = separatorEncoding.input_ids.data[0];
  const session = await ort.InferenceSession.create(modelPath, { intraOpNumThreads: 1, interOpNumThreads: 1 });
  const scores = [];
  for (const { premise, hypothesis } of pairs) {
    const premiseOnly = await tokenizer(premise, { truncation: false, padding: false });
    const untruncated = await tokenizer(premise, { text_pair: hypothesis, truncation: false, padding: false });
    const encoded = await tokenizer(premise, { text_pair: hypothesis, truncation: true, max_length: maxLength, padding: false });
    const untruncatedLength = untruncated.input_ids.dims.at(-1);
    const length = encoded.input_ids.dims.at(-1);
    const pairAffected = untruncatedLength !== premiseOnly.input_ids.dims.at(-1)
      || String(untruncated.input_ids.data) !== String(premiseOnly.input_ids.data);
    const separatorCount = Array.from(untruncated.input_ids.data).filter((id) => String(id) === String(separator)).length;
    if (!pairAffected || separatorCount < 2) {
      throw new Error('pair tokenizer did not produce a verified two-sequence separator encoding');
    }
    const feeds = {};
    for (const inputName of session.inputNames) {
      if (!(inputName in encoded)) throw new Error('tokenizer omitted required model input: ' + inputName);
      feeds[inputName] = new ort.Tensor('int64', BigInt64Array.from(encoded[inputName].data, BigInt), encoded[inputName].dims);
    }
    const output = await session.run(feeds);
    const logits = Array.from(output[session.outputNames[0]].data);
    if (logits.length !== 3) throw new Error('model did not return three logits');
    const probabilities = softmax(logits);
    scores.push({ contradiction: probabilities[0], neutral: probabilities[2], entailment: probabilities[1], truncated: untruncatedLength > length });
  }
  process.stdout.write(JSON.stringify(scores));
})().catch((error) => {
  process.stderr.write(String(error.stack || error));
  process.exitCode = 1;
});
"""


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def _node_dependencies() -> tuple[str, str]:
    runtime = _repo_root() / "src" / "hswm" / "effect-runtime" / "node_modules"
    onnx = runtime / "onnxruntime-node"
    transformers = runtime / "@huggingface" / "transformers"
    if not onnx.is_dir() or not transformers.is_dir():
        raise RuntimeError("required local Node NLI dependencies are unavailable")
    return str(onnx), str(transformers)


def _read_labels(model_dir: Path) -> None:
    config = json.loads((model_dir / "config.json").read_text(encoding="utf-8"))
    mapping = {str(index): str(label).lower() for index, label in config.get("id2label", {}).items()}
    if mapping != _EXPECTED_LABELS:
        raise RuntimeError(f"unexpected id2label mapping: {mapping!r}")


def _verify_locked_model(model_dir: Path, precision: str) -> str:
    lock_name = "refutation-nli-source-lock.json" if precision == "qint8" else "refutation-nli-fp32-source-lock.json"
    lock = json.loads(Path(__file__).with_name(lock_name).read_text(encoding="utf-8"))
    model = lock.get("model")
    hydration = lock.get("local_hydration")
    if not isinstance(model, dict) or not isinstance(hydration, dict):
        raise RuntimeError("NLI source lock is malformed")
    if hydration.get("status") != "HYDRATED_NODE_SMOKE_PASS":
        raise RuntimeError("NLI source lock does not admit local inference")
    model_file = _PRECISION_FILES[precision]
    required = _COMMON_FILES + (model_file,)
    expected_local = hydration.get("local_file_sha256")
    if not isinstance(expected_local, dict) or set(expected_local) != set(required):
        raise RuntimeError("NLI source lock has an incomplete local file set")
    file_records = model.get("files", [])
    if "file" in model:
        file_records = [model["file"]]
    locked_files = {item.get("path"): item for item in file_records if isinstance(item, dict)}
    if model_file not in locked_files:
        raise RuntimeError("NLI source lock has an incomplete upstream file set")
    for relative in required:
        actual = hashlib.sha256((model_dir / relative).read_bytes()).hexdigest()
        if actual != expected_local[relative]:
            raise RuntimeError(f"local NLI artifact digest differs: {relative}")
        lfs = locked_files.get(relative, {}).get("hub_lfs_sha256")
        if lfs is not None and actual != lfs:
            raise RuntimeError(f"local NLI artifact differs from upstream LFS digest: {relative}")
    return model_file


class OfflineNLI:
    """Score a premise/hypothesis pair with a local public ONNX model."""

    def __init__(self, model_dir: str | Path, *, precision: str = "qint8", node_bin: str = "node", max_length: int = 512) -> None:
        self.model_dir = Path(model_dir).resolve()
        self.node_bin = node_bin
        self.max_length = max_length
        self.precision = precision
        if not isinstance(max_length, int) or isinstance(max_length, bool) or max_length < 3:
            raise ValueError("max_length must be an integer of at least 3")
        if precision not in _PRECISION_FILES:
            raise ValueError("precision must be qint8 or fp32")
        required = _COMMON_FILES + (_PRECISION_FILES[precision],)
        missing = [name for name in required if not (self.model_dir / name).is_file()]
        if missing:
            raise FileNotFoundError(f"local NLI model is incomplete: {', '.join(missing)}")
        _read_labels(self.model_dir)
        self._model_file = _verify_locked_model(self.model_dir, precision)
        self._onnx, self._transformers = _node_dependencies()

    def score_many(self, pairs: list[tuple[str, str]]) -> list[dict[str, float | bool]]:
        if not isinstance(pairs, list) or not 1 <= len(pairs) <= 64:
            raise ValueError("pairs must contain 1..64 premise/hypothesis pairs")
        payload_pairs = []
        for pair in pairs:
            if not isinstance(pair, tuple) or len(pair) != 2 or not all(isinstance(value, str) for value in pair):
                raise TypeError("each pair must be a premise/hypothesis string tuple")
            payload_pairs.append({"premise": pair[0], "hypothesis": pair[1]})
        completed = subprocess.run(
            [self.node_bin, "-e", _NODE_BRIDGE, self._onnx, self._transformers,
             str(self.model_dir), str(self.max_length), str(self.model_dir / self._model_file)],
            check=False,
            capture_output=True,
            text=True,
            input=json.dumps({"pairs": payload_pairs}),
            timeout=60,
        )
        if completed.returncode:
            raise RuntimeError(f"local ONNX NLI failed: {completed.stderr.strip()}")
        results = json.loads(completed.stdout)
        if not isinstance(results, list) or len(results) != len(pairs):
            raise RuntimeError("local ONNX NLI returned an invalid batch result")
        checked = []
        for result in results:
            expected = {"contradiction", "neutral", "entailment", "truncated"}
            if not isinstance(result, dict) or set(result) != expected or not isinstance(result["truncated"], bool):
                raise RuntimeError("local ONNX NLI returned an invalid result")
            scores = {label: result[label] for label in ("contradiction", "neutral", "entailment")}
            if not all(isinstance(value, float) and 0.0 <= value <= 1.0 for value in scores.values()):
                raise RuntimeError("local ONNX NLI returned invalid probabilities")
            if abs(sum(scores.values()) - 1.0) > 1e-6:
                raise RuntimeError("local ONNX NLI probabilities do not sum to one")
            checked.append({**scores, "truncated": result["truncated"]})
        return checked

    def score(self, premise: str, hypothesis: str) -> dict[str, float | bool]:
        return self.score_many([(premise, hypothesis)])[0]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--precision", choices=("qint8", "fp32"), default="qint8")
    parser.add_argument("--max-length", type=int, default=512)
    args = parser.parse_args()
    payload = json.load(__import__("sys").stdin)
    if not isinstance(payload, dict) or set(payload) != {"pairs"} or not isinstance(payload["pairs"], list):
        raise ValueError("stdin must be a JSON object with pairs")
    if not all(isinstance(pair, list) and len(pair) == 2 and all(isinstance(value, str) for value in pair) for pair in payload["pairs"]):
        raise ValueError("pairs must be JSON string pairs")
    pairs = [tuple(pair) for pair in payload["pairs"]]
    print(json.dumps(OfflineNLI(args.model_dir, precision=args.precision, max_length=args.max_length).score_many(pairs)))


if __name__ == "__main__":
    main()
