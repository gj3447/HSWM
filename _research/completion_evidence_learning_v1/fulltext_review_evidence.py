"""Verify public full-text fallback evidence without storing its text in Git.

The source lock is deliberately a small provenance record.  It binds a SciFact
case's pre-existing abstract digest to a separately hydrated public artifact;
it does not decide the case's NLI label.  In particular, a successfully
verified full-text source is only a condition-bounded review candidate.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

FULLTEXT_FOUND_CONDITIONAL = "FULLTEXT_FOUND_CONDITIONAL"
ABSTRACT_ONLY_INSUFFICIENT = "ABSTRACT_ONLY_INSUFFICIENT"
NOT_HYDRATED = "NOT_HYDRATED"
BYTE_HASH_MISMATCH = "BYTE_HASH_MISMATCH"
LOCATOR_MISSING = "LOCATOR_MISSING"
INPUT_ABSTRACT_MISMATCH = "INPUT_ABSTRACT_MISMATCH"
OVERGENERALIZED_REJECTED = "OVERGENERALIZED_REJECTED"


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def load_lock(lock_path: str | Path) -> dict[str, Any]:
    """Load and minimally validate a full-text-review-sources/v1 lock."""
    payload = json.loads(Path(lock_path).read_text(encoding="utf-8"))
    if payload.get("schema") != "fulltext-review-sources/v1":
        raise ValueError("unsupported source-lock schema")
    cases = payload.get("cases")
    if not isinstance(cases, list) or not cases:
        raise ValueError("lock must contain non-empty cases")
    return payload


def _safe_artifact(root: Path, relative: str) -> Path | None:
    candidate = (root / relative).resolve()
    try:
        candidate.relative_to(root.resolve())
    except ValueError:
        return None
    return candidate


def _validate_case_shape(case: dict[str, Any]) -> str | None:
    if not isinstance(case.get("locator"), dict) or not case["locator"].get("value"):
        return LOCATOR_MISSING
    if not isinstance(case.get("locator_verification"), dict):
        return LOCATOR_MISSING
    disposition = case.get("disposition", {})
    if disposition.get("status") != FULLTEXT_FOUND_CONDITIONAL:
        return OVERGENERALIZED_REJECTED
    if disposition.get("automatic_verdict") != "PROHIBITED":
        return OVERGENERALIZED_REJECTED
    if case.get("evidence_level") == "abstract-only":
        return ABSTRACT_ONLY_INSUFFICIENT
    if case.get("evidence_level") != "full-text":
        return LOCATOR_MISSING
    if not disposition.get("condition") or not disposition.get("not_established"):
        return OVERGENERALIZED_REJECTED
    return None


def _normalized_sha256(text: str) -> str:
    return hashlib.sha256(" ".join(text.split()).encode("utf-8")).hexdigest()


def _joined_pages(pages: list[int]) -> str:
    return (
        "–".join(map(str, pages))
        if len(pages) == 2 and pages[1] == pages[0] + 1
        else ", ".join(map(str, pages))
    )


def _locator_matches(artifact: Path, verification: dict[str, Any]) -> bool:
    """Confirm the named locator in the hydrated source, without returning text."""
    locator = verification.get("locator")
    visible = verification.get("visible")
    if not isinstance(locator, dict) or not isinstance(visible, dict):
        return False
    if any(locator.get(key) != value for key, value in visible.items()):
        return False
    kind = verification.get("kind")
    if kind == "xml-elements":
        try:
            root = ET.parse(artifact).getroot()
        except ET.ParseError:
            return False
        expected = verification.get("elements")
        if not isinstance(expected, list) or not expected:
            return False
        element_ids = [item.get("id") for item in expected]
        if visible.get("source_elements") != element_ids:
            return False
        if locator.get("value") != f"{visible.get('figure')} (XML {', '.join(element_ids)})":
            return False
        indexed = {node.attrib.get("id"): node for node in root.iter() if node.attrib.get("id")}
        for item in expected:
            node = indexed.get(item.get("id"))
            if node is None or _normalized_sha256("".join(node.itertext())) != item.get("normalized_sha256"):
                return False
        return True
    if kind == "pdftotext-page":
        pages = verification.get("pages")
        if not isinstance(pages, list) or not pages:
            return False
        page_numbers = [item.get("pdf_page") for item in pages]
        printed_pages = [item.get("printed_page") for item in pages]
        if visible.get("pdf_pages") != page_numbers or visible.get("printed_pages") != "–".join(
            printed_pages
        ):
            return False
        canonical = f"{visible.get('figure')} (printed pp. {visible.get('printed_pages')}, PDF pp. {_joined_pages(page_numbers)})"
        if locator.get("value") != canonical:
            return False
        for page_spec in pages:
            page = page_spec.get("pdf_page")
            terms = page_spec.get("required_terms")
            if not isinstance(page, int) or page < 1 or not isinstance(terms, list):
                return False
            try:
                extracted = subprocess.run(
                    ["pdftotext", "-f", str(page), "-l", str(page), str(artifact), "-"],
                    check=True,
                    capture_output=True,
                    text=True,
                    timeout=15,
                ).stdout
            except (FileNotFoundError, subprocess.SubprocessError):
                return False
            normalized = " ".join(extracted.split())
            if page_spec.get("printed_page") not in normalized:
                return False
            if _normalized_sha256(extracted) != page_spec.get("normalized_sha256") or not all(
                term in normalized for term in terms
            ):
                return False
        return True
    return False


def verify_hydrated_sources(lock_path: str | Path, artifact_root: str | Path) -> dict[str, dict[str, Any]]:
    """Check only local hydrated bytes, returning diagnostics keyed by case ID.

    It never downloads and never emits source text.  Missing or changed public
    bytes fail closed rather than silently refreshing the pin.
    """
    payload = load_lock(lock_path)
    root = Path(artifact_root)
    outcomes: dict[str, dict[str, Any]] = {}
    for case in payload["cases"]:
        case_id = case["case_id"]
        shape_error = _validate_case_shape(case)
        artifact = _safe_artifact(root, case.get("artifact", ""))
        if shape_error:
            status = shape_error
        elif artifact is None or not artifact.is_file():
            status = NOT_HYDRATED
        elif _sha256(artifact) != case["source"]["sha256"]:
            status = BYTE_HASH_MISMATCH
        elif not _locator_matches(artifact, {**case["locator_verification"], "locator": case["locator"]}):
            status = LOCATOR_MISSING
        else:
            status = FULLTEXT_FOUND_CONDITIONAL
        outcomes[case_id] = {
            "status": status,
            "case_id": case_id,
            "existing_number": case["existing_number"],
            "input_abstract_sha256": case["input_abstract_sha256"],
            "source_sha256": case["source"]["sha256"],
            "artifact": case.get("artifact"),
            "source_locator": case.get("locator"),
            "condition": case.get("disposition", {}).get("condition"),
            "not_established": case.get("disposition", {}).get("not_established"),
        }
    return outcomes


def review_fulltext(
    case_id: str,
    source_sha: str,
    lock_path: str | Path,
    artifact_root: str | Path,
) -> dict[str, Any]:
    """Return one opaque, source-SHA-bound full-text review result.

    `source_sha` is the digest of the already-input abstract/source record, not
    a digest of a claim string.  No successful branch returns ``REFUTED``.
    """
    payload = load_lock(lock_path)
    match = next((item for item in payload["cases"] if item["case_id"] == case_id), None)
    if match is None:
        raise KeyError(f"unknown case: {case_id}")
    outcome = verify_hydrated_sources(lock_path, artifact_root)[case_id]
    if source_sha != match["input_abstract_sha256"]:
        outcome["status"] = INPUT_ABSTRACT_MISMATCH
    return outcome


def review_cases(lock_path: str | Path, artifact_root: str | Path) -> dict[str, dict[str, Any]]:
    """Review every pinned case; convenience wrapper for bounded batch use."""
    return verify_hydrated_sources(lock_path, artifact_root)


def main() -> int:
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("lock_path")
    parser.add_argument("artifact_root")
    parser.add_argument("--case-id")
    parser.add_argument("--source-sha")
    args = parser.parse_args()
    if bool(args.case_id) != bool(args.source_sha):
        parser.error("--case-id and --source-sha must be used together")
    result = (
        review_fulltext(args.case_id, args.source_sha, args.lock_path, args.artifact_root)
        if args.case_id
        else review_cases(args.lock_path, args.artifact_root)
    )
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
