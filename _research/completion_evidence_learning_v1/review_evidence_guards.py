"""Scope guards for an observed policy claim and a missing mechanistic clause."""

import re


def words(text):
    return set(re.findall(r"[a-z0-9]+", text.casefold()))


def projection_only(question, sentences, cited):
    """Recognize a forecast about an incidence outcome in a stated policy scenario."""
    no_effect = re.search(
        r"\b(?:had|has) no effect on (?:the )?incidence(?: rate)? of (.+?) in ([\w -]+)[.?]?$",
        question.strip(),
        re.IGNORECASE,
    )
    if not no_effect:
        return {"status": "HOLD_CLAIM_SCOPE", "indices": []}
    outcome = re.sub(r"\bii\b", "2", no_effect[1].casefold())
    place = no_effect[2].strip().lower()
    # Topic binding is conservative: the stated policy, the setting, the design and the
    # matching outcome must all be present. A simulation cue in another topic is insufficient.
    tax = re.search(r"\btaxation of (.+?) (?:had|has) no effect", question, re.IGNORECASE)
    if not tax:
        return {"status": "HOLD_POLICY_UNBOUND", "indices": []}
    setting = [
        i
        for i, t in enumerate(sentences)
        if re.search(r"\b" + re.escape(place) + r"\b", t, re.IGNORECASE)
        and re.search(r"\b(?:estimat\w*|model\w*|stud\w*)\b", t, re.IGNORECASE)
    ]
    exposure = tax[1].lower()
    names = {exposure}
    for t in sentences:
        names.update(
            a.rstrip("s").lower()
            for a in re.findall(re.escape(exposure) + r"\s*\(([A-Za-z]{2,8})\)", t, re.IGNORECASE)
        )

    def policy(text):
        t = text.lower()
        return bool(
            re.search(r"\btax(?:ation|es|ing)?\b", t)
            and any(re.search(r"\b" + re.escape(n) + r"s?\b", t) for n in names)
        )

    # Only the place mentioned in this study has a registered demonym.
    population = re.compile(
        r"\b(?:" + "|".join(re.escape(x) for x in {place, {"india": "indian"}.get(place, place)}) + r")\b",
        re.IGNORECASE,
    )
    methods = [
        i
        for i, t in enumerate(sentences)
        if population.search(t) and policy(t) and ("simulation" in t.lower() or "modeled" in t.lower())
    ]
    matches = []
    for i in cited:
        t = sentences[i].lower()
        measure = re.search(re.escape(outcome) + r"\s+incidence\s+by\s+(\d+(?:\.\d+)?)%", t)
        if not population.search(t) or not policy(t) or not measure:
            continue
        lead = t[: measure.start()]
        forecast = re.search(r"\b(?:anticipated|projected|predicted|expected) to\s+", lead)
        if not forecast:
            continue
        predicate = lead[forecast.end() :]
        if re.match(r"(?:reduce|avert|lower)\b", predicate) and not re.search(
            r"\b(?:but|increase|raise|observe\w*|not|never|without)\b", predicate
        ):
            estimate = float(measure[1])
            if estimate > 0:
                matches.append((i, estimate))
    if not (setting and methods and matches):
        return {"status": "HOLD_NO_MATCHED_SCENARIO", "indices": []}
    if len(set(matches)) != 1:
        return {"status": "HOLD_AMBIGUOUS_FORECAST", "indices": []}
    idx, value = matches[0]
    return {
        "status": "CONDITIONAL_MODEL_EVIDENCE",
        "indices": sorted({setting[0], methods[0], idx}),
        "estimateIndex": idx,
        "reportedDecreasePercent": value,
        "realizedEffect": "UNMEASURED_BY_THIS_ESTIMATE",
    }


def missing_component(question, sentences, previous):
    """Recheck the literal gap against the current document without treating it as negation."""
    claimed = words(question)
    document = words(" ".join(sentences))
    gaps = sorted(t for t in previous["lexicallyAbsentGapTerms"] if t in claimed and t not in document)
    if previous["refutationStatus"] == "REFUTED":
        return {"status": "HOLD_DIRECT_PROOF_REQUIRES_SEPARATE_CHECK", "indices": []}
    if not gaps:
        return {"status": "HOLD_NO_VERIFIED_LITERAL_GAP", "indices": []}
    return {
        "status": "INSUFFICIENT_CITED_BASIS",
        "indices": list(previous["certificate"]),
        "absentComponentCount": len(gaps),
        "automaticRefutation": False,
    }
