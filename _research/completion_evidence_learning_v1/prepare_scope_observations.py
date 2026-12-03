"""Prepare a small, source-pinned quantitative observation transfer fixture.

This is a data-preparation utility, not a model runner.  It reads a frozen
public institutional response, checks its exact bytes, renders observation
sentences from the records, and computes expected relations from numeric specs.
No prediction, private input, or network service other than the pinned public
source is used.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from prepare_refutation_transfer import write_once

SOURCE_URL = (
    "https://api.worldbank.org/v2/country/USA;CAN;IND;JPN/indicator/SP.POP.TOTL"
    "?date=2020:2021&format=json&per_page=100"
)
SOURCE_SHA256 = "95e6aa496dd23fb927948eeeca8b43b9ccb024d65eede866141b1855a6e6ba58"
SOURCE_BYTES = 1669
SOURCE_ID = "world-bank:SP.POP.TOTL:2020-2021:USA-CAN-IND-JPN:v1"
OUT_ROOT = Path(".hswm-local/refutation-transfer-20261203/observations")

FRESH_SOURCE_URL = (
    "https://api.worldbank.org/v2/country/DEU;BRA;ZAF;AUS/indicator/SP.POP.TOTL"
    "?date=2018:2019&format=json&per_page=100"
)
FRESH_SOURCE_SHA256 = "3fa91852f0b73dedd6f31569c367030e38cd87881733c757975b762a992fc68e"
FRESH_SOURCE_BYTES = 1673
FRESH_SOURCE_ID = "world-bank:SP.POP.TOTL:2018-2019:DEU-BRA-ZAF-AUS:v1"
FRESH_OUT_ROOT = Path(".hswm-local/refutation-transfer-20261203/observations-fresh")


@dataclass(frozen=True)
class Series:
    name: str
    source_url: str
    source_sha256: str
    source_bytes: int
    source_id: str
    output_root: Path


def _json_bytes(rows: list[dict[str, Any]]) -> bytes:
    return b"".join(
        json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8") + b"\n"
        for row in rows
    )


def _records(raw: bytes, series: Series) -> dict[tuple[str, int], int]:
    digest = hashlib.sha256(raw).hexdigest()
    if len(raw) != series.source_bytes or digest != series.source_sha256:
        raise ValueError(
            "pinned source mismatch: expected "
            f"{series.source_sha256}/{series.source_bytes}, got {digest}/{len(raw)}"
        )
    document = json.loads(raw)
    if not isinstance(document, list) or len(document) != 2 or not isinstance(document[1], list):
        raise ValueError("unexpected public source envelope")
    result: dict[tuple[str, int], int] = {}
    for row in document[1]:
        country = row.get("countryiso3code")
        year = row.get("date")
        value = row.get("value")
        if not isinstance(country, str) or not isinstance(year, str) or not isinstance(value, int):
            raise TypeError("incomplete population observation")
        result[(country, int(year))] = value
    if len(result) != 8:
        raise ValueError("source did not contain the pinned observation set")
    return result


NAMES = {
    "CAN": "Canada",
    "USA": "the United States",
    "IND": "India",
    "JPN": "Japan",
    "AUS": "Australia",
    "BRA": "Brazil",
    "DEU": "Germany",
    "ZAF": "South Africa",
}


def _observation(country: str, year: int, value: int) -> str:
    return f"The recorded total population of {NAMES[country]} in {year} was {value:,} people."


def _score(spec: dict[str, Any], values: dict[tuple[str, int], int]) -> str:
    """Derive a relation solely from numeric source records and declared comparator."""
    left = values[(spec["left_country"], spec["left_year"])]
    if spec["kind"] == "equals":
        actual = left == spec["claimed_value"]
    elif spec["kind"] == "compare":
        right = values[(spec["right_country"], spec["right_year"])]
        actual = left > right if spec["operator"] == ">" else left < right
    else:
        raise ValueError(f"unknown numeric spec: {spec['kind']}")
    return "SUPPORTED" if actual else "REFUTED"


def _question(spec: dict[str, Any]) -> str:
    country = NAMES[spec["left_country"]]
    if spec["kind"] == "equals":
        return (
            f"Was the total population of {country} {spec['claimed_value']:,} people in {spec['left_year']}?"
        )
    right = NAMES[spec["right_country"]]
    word = "larger" if spec["operator"] == ">" else "smaller"
    return f"Was the total population of {country} {word} than that of {right} in {spec['left_year']}?"


def _case(
    uid: str, split: str, spec: dict[str, Any], values: dict[tuple[str, int], int], series: Series
) -> tuple[dict[str, Any], dict[str, Any]]:
    used = [(spec["left_country"], spec["left_year"])]
    if spec["kind"] == "compare":
        used.append((spec["right_country"], spec["right_year"]))
    sentences = [_observation(country, year, values[(country, year)]) for country, year in used]
    expected = _score(spec, values)
    input_row = {
        "uid": uid,
        "split": split,
        "question": _question(spec),
        "sentences": sentences,
        "cited": list(range(len(sentences))),
        "task": "historical_quantitative_relation",
        "sourceId": series.source_id,
    }
    reference_row = {
        "uid": uid,
        "split": split,
        "sourceId": series.source_id,
        "sourceUrl": series.source_url,
        "sourceSha256": series.source_sha256,
        "sourceBytes": series.source_bytes,
        "observationKeys": [f"{country}:{year}" for country, year in used],
        "numericSpec": spec,
        "gold": expected,
        "goldMethod": "deterministic_numeric_comparator_v1",
        "goldIsModelPrediction": False,
    }
    return input_row, reference_row


# Each tuple specifies a question. The label is calculated from the independent source bytes.
QUESTIONS = {
    ("development", "dev"): [
        ("CAN", 2020, "=", 38028638),
        ("CAN", 2020, "=", 38239864),
        ("USA", 2020, "=", 331578104),
        ("USA", 2020, "=", 332100166),
        ("USA", 2020, ">", "CAN"),
        ("CAN", 2020, ">", "USA"),
        ("CAN", 2020, "<", "USA"),
        ("USA", 2020, "<", "CAN"),
        ("CAN", 2020, "=", 331578104),
        ("USA", 2020, "=", 38028638),
    ],
    ("condition", "condition"): [
        ("IND", 2021, "=", 1414203896),
        ("IND", 2021, "=", 1402617695),
        ("JPN", 2021, "=", 125681593),
        ("JPN", 2021, "=", 126261000),
        ("IND", 2021, ">", "JPN"),
        ("JPN", 2021, ">", "IND"),
        ("JPN", 2021, "<", "IND"),
        ("IND", 2021, "<", "JPN"),
        ("IND", 2021, "=", 125681593),
        ("JPN", 2021, "=", 1414203896),
    ],
    ("fresh_condition", "fresh"): [
        ("AUS", 2018, "=", 24963258),
        ("AUS", 2018, "=", 25334826),
        ("BRA", 2018, "=", 206107261),
        ("BRA", 2018, "=", 207455459),
        ("BRA", 2018, ">", "DEU"),
        ("DEU", 2018, ">", "BRA"),
        ("ZAF", 2018, ">", "AUS"),
        ("AUS", 2018, "<", "ZAF"),
        ("DEU", 2018, "=", 58613001),
        ("ZAF", 2018, "=", 82905782),
    ],
}


def question_specs(series_name):
    for (split, prefix), entries in QUESTIONS.items():
        if (prefix == "fresh") != (series_name == "fresh"):
            continue
        for i, (country, year, operator, operand) in enumerate(entries, 1):
            spec = {"left_country": country, "left_year": year}
            if operator == "=":
                spec.update(kind="equals", claimed_value=operand)
            else:
                spec.update(kind="compare", operator=operator, right_country=operand, right_year=year)
            yield f"{prefix}-{i:02d}", split, spec


def _series(name: str) -> Series:
    if name == "baseline":
        return Series("baseline", SOURCE_URL, SOURCE_SHA256, SOURCE_BYTES, SOURCE_ID, OUT_ROOT)
    if name == "fresh":
        return Series(
            "fresh",
            FRESH_SOURCE_URL,
            FRESH_SOURCE_SHA256,
            FRESH_SOURCE_BYTES,
            FRESH_SOURCE_ID,
            FRESH_OUT_ROOT,
        )
    raise ValueError(f"unknown series: {name}")


def prepare(series_name: str = "baseline", output_root: Path | None = None) -> dict[str, Any]:
    series = _series(series_name)
    destination = output_root or series.output_root
    destination.mkdir(mode=0o700, parents=True, exist_ok=True)
    source = Path(__file__).with_name(f"world-bank-population-{series.name}-20261203.json")
    values = _records(source.read_bytes(), series)
    specs = question_specs(series.name)
    pairs = [_case(uid, split, spec, values, series) for uid, split, spec in specs]
    inputs = [input_row for input_row, _ in pairs]
    references = [reference_row for _, reference_row in pairs]
    expected_rows = 20 if series.name == "baseline" else 10
    expected_splits = {"development", "condition"} if series.name == "baseline" else {"fresh_condition"}
    if len(inputs) != expected_rows or {row["split"] for row in inputs} != expected_splits:
        raise AssertionError("fixture cardinality/split invariant failed")
    if {row["gold"] for row in references} != {"SUPPORTED", "REFUTED"}:
        raise AssertionError("fixture requires positive and hard-negative cases")
    input_bytes = _json_bytes(inputs)
    reference_bytes = _json_bytes(references)
    write_once(destination / "inputs.jsonl", input_bytes)
    write_once(destination / "references.jsonl", reference_bytes)
    return {
        "inputs": {
            "sha256": hashlib.sha256(input_bytes).hexdigest(),
            "bytes": len(input_bytes),
            "rows": len(inputs),
        },
        "references": {
            "sha256": hashlib.sha256(reference_bytes).hexdigest(),
            "bytes": len(reference_bytes),
            "rows": len(references),
        },
        "series": series.name,
        "source": {"sha256": series.source_sha256, "bytes": series.source_bytes},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--series", choices=("baseline", "fresh"), default="baseline")
    parser.add_argument("--fresh", action="store_true", help="alias for --series fresh")
    parser.add_argument("--output-root", type=Path)
    args = parser.parse_args()
    if args.fresh and args.series != "baseline":
        parser.error("--fresh cannot be combined with a non-baseline --series")
    print(json.dumps(prepare("fresh" if args.fresh else args.series, args.output_root), sort_keys=True))


if __name__ == "__main__":
    main()
