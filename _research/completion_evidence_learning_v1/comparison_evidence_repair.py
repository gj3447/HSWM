"""Retrieve explicit quantitative comparison evidence without scoring a case.

Inputs contain only question, optional OBS context, certificate, and sentences.
The result preserves source-order measurements. It accepts no IDs, labels,
rationales, model scores, or causal evaluator.
"""

from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Any


REGISTRATION = "hswm-comparison-evidence-repair/v1"
WORD = re.compile(r"[a-z0-9]+")
UP = frozenset({"higher", "greater", "more", "larger", "increase", "increased"})
DOWN = frozenset({"lower", "less", "fewer", "smaller", "decrease", "decreased"})
GOALS = frozenset({"favorable", "favourable", "hospitable", "healthy", "healthier", "safe", "safer", "beneficial", "better"})
STOP = frozenset({"which", "group", "groups", "had", "has", "with", "was", "were", "the", "a", "an", "than", "did", "does", "is", "are", "for", "in", "of", "and", "or", "to", "by", "higher", "greater", "more", "larger", "increase", "increased", "lower", "less", "fewer", "smaller", "decrease", "decreased", "rate", "rates", "value", "values", "among", "environment", "environments", "condition", "conditions", "setting", "settings"})
POPULATION = frozenset({"birth", "births", "patient", "patients", "adult", "adults", "child", "children", "participant", "participants", "boy", "boys", "girl", "girls", "man", "men", "woman", "women", "mouse", "mice", "rat", "rats", "subject", "subjects", "infant", "infants", "neonatal", "older", "elderly"})
FAMILIES = {
    "mortality": frozenset({"mortality", "death", "deaths"}),
    "survival": frozenset({"survival", "survive", "survived", "alive"}),
    "response": frozenset({"response", "responder", "responders", "remission"}),
    "incidence": frozenset({"incidence", "infection", "infections", "disease"}),
}
GROUP = r"[A-Z][A-Za-z0-9_-]*(?:\s+[A-Z][A-Za-z0-9_-]*)?"
FRACTION = re.compile(rf"(?P<group>{GROUP})\s+(?:had|has|with)\s+(?P<numerator>\d+)\s*/\s*(?P<denominator>\d+)\s+(?P<endpoint>[a-z][a-z -]{{0,30}}?)(?=(?:,|;|\band\b|\bwhile\b|\bwhereas\b|\.)|$)")
MEASURE = re.compile(rf"(?P<group>{GROUP})\s+(?:had|has|with)\s+(?P<value>\d+(?:\.\d+)?)\s*(?P<unit>%|[A-Za-z]+(?:/[A-Za-z]+)?)\s+(?P<endpoint>[a-z][a-z -]{{0,30}}?)\s*\(\s*n\s*=\s*(?P<denominator>\d+)\s*\)")
PER_POP = re.compile(r"^\s*(?:the\s+)?(?P<endpoint>[a-z][a-z -]{0,30}?)\s+was\s+(?P<first>\d+(?:\.\d+)?)\s+in\s+(?P<one>[a-z][a-z-]*)\s+and\s+(?P<second>\d+(?:\.\d+)?)\s+in\s+(?P<two>[a-z][a-z-]*)\s+per\s+(?P<denominator>\d+)\s+(?P<population>[a-z][a-z -]{0,30}?)\s*\.?\s*$", re.I)


@dataclass(frozen=True)
class Entry:
    group: str
    value: float
    unit: str
    rate_denominator: int | None
    group_sample_size: int | None
    endpoint: str
    population: str


def word_list(text: str) -> list[str]:
    return WORD.findall(text.lower())


def words(text: str) -> set[str]:
    return set(word_list(text))


def stem(word: str) -> str:
    return word[:-1] if word.endswith("s") and len(word) > 3 else word


def terms(text: str) -> set[str]:
    return {stem(word) for word in word_list(text) if word not in STOP}


def direction(question: str) -> str | None:
    value = words(question)
    return "higher" if value & UP and not value & DOWN else "lower" if value & DOWN and not value & UP else None


def families(text: str) -> set[str]:
    found = words(text)
    return {name for name, members in FAMILIES.items() if found & members}


def obs_words(observation: str) -> set[str]:
    match = re.match(r"^\s*OBS\s*:\s*(.*?)(?=\b(?:OBS|CLAIM|GAP)\s*:|$)", observation, re.I | re.S)
    return words(match.group(1)) if match else set()


def normal(text: str) -> str:
    return " ".join(word_list(text))


def entries(sentence: str) -> list[Entry]:
    per = PER_POP.fullmatch(sentence)
    if per:
        denom = int(per["denominator"])
        if denom <= 0:
            return []
        endpoint, population = normal(per["endpoint"]), normal(per["population"])
        return [Entry(per["one"], float(per["first"]), f"per_{denom}", denom, None, endpoint, population),
                Entry(per["two"], float(per["second"]), f"per_{denom}", denom, None, endpoint, population)]
    matched = list(FRACTION.finditer(sentence))
    if matched:
        if any(int(value["denominator"]) <= 0 for value in matched):
            return []
        return [Entry(value["group"], int(value["numerator"]) / int(value["denominator"]), "fraction", int(value["denominator"]), None, normal(value["endpoint"]), "") for value in matched]
    matched = list(MEASURE.finditer(sentence))
    if any(int(value["denominator"]) <= 0 for value in matched):
        return []
    return [Entry(value["group"], float(value["value"]), value["unit"].lower(), None, int(value["denominator"]), normal(value["endpoint"]), "") for value in matched]


def population_connection(question: str, values: list[Entry]) -> dict[str, Any]:
    asked = {stem(word) for word in words(question) if word in POPULATION}
    source = terms(" ".join(value.population + " " + value.group for value in values))
    matched = sorted(asked & source)
    return {"question_population_terms": sorted(asked), "source_population_terms": sorted(source),
            "matched_population_terms": matched,
            "status": "QUESTION_UNSPECIFIED" if not asked else "MATCHED" if matched else "MISMATCH"}


def target_connection(question: str, values: list[Entry]) -> dict[str, Any]:
    asked, source = words(question), words(" ".join(value.group + " " + value.population + " " + value.endpoint for value in values))
    categories = {
        "mouse": (bool(asked & {"mouse", "mice", "murine"}), bool(source & {"mouse", "mice", "murine"})),
        "rat": (bool(asked & {"rat", "rats"}), bool(source & {"rat", "rats"})),
        "female": (bool(asked & {"female", "females", "woman", "women", "girl", "girls"}), bool(source & {"female", "females", "girl", "girls"})),
        "male": (bool(asked & {"male", "males", "man", "men", "boy", "boys"}), bool(source & {"male", "males", "boy", "boys"})),
        "infant": (bool(asked & {"infant", "infants", "neonatal", "birth", "births", "child", "children"}), bool(source & {"infant", "infants", "neonatal", "birth", "births", "child", "children"})),
        "adult": (bool(asked & {"older", "adult", "adults", "elderly", "women", "woman", "men", "man"}), bool(source & {"older", "adult", "adults", "elderly", "women", "woman", "men", "man"})),
    }
    mentioned = [name for name, (needed, _present) in categories.items() if needed]
    mismatch = [name for name, (needed, present) in categories.items() if needed and not present]
    return {"mentioned_target_categories": mentioned, "mismatched_target_categories": mismatch,
            "status": "MATCHED" if mentioned and not mismatch else "MISMATCH" if mismatch else "QUESTION_UNSPECIFIED"}


def inspect(question: str, observation: str, sentence: str) -> tuple[str | None, list[Entry], dict[str, Any] | None, dict[str, Any] | None]:
    if re.search(r"\b(?:mean|average|median)\b", sentence, re.I) and len(entries(sentence)) < 2:
        return "MEAN_ONLY", [], None, None
    if re.search(r"\b(?:at least|at most|between)\b|\d+\s*(?:-|to)\s*\d+", sentence, re.I):
        return "QUALIFIED_OR_RANGE_VALUE_UNSUPPORTED", [], None, None
    if len(re.findall(r"\b\d+(?:\.\d+)?\s+in\s+[a-z][a-z-]*", sentence, re.I)) > 2:
        return "TOO_MANY_GROUP_MEASURES", [], None, None
    asked_direction, goals = direction(question), words(question) & GOALS
    if re.search(r"\bnot\s+(?:higher|lower|greater|less|more|fewer)\b", question, re.I):
        return "QUESTION_NEGATED_COMPARISON", [], None, None
    if asked_direction is None and not goals:
        return "QUESTION_NOT_DIRECTIONAL", [], None, None
    if re.search(r"\+|\b(?:combined|pooled|bundle)\b", sentence, re.I):
        return "AMBIGUOUS_GROUP_BUNDLE", [], None, None
    values = entries(sentence)
    if len(values) > 2:
        return "TOO_MANY_GROUP_MEASURES", values, None, None
    if len(values) != 2:
        return "NEEDS_TWO_EXPLICIT_GROUP_MEASURES", values, None, None
    left, right = values
    if left.group.casefold() == right.group.casefold():
        return "GROUPS_NOT_DISTINCT", values, None, None
    if left.unit != right.unit:
        return "UNIT_MISMATCH", values, None, None
    if left.endpoint != right.endpoint:
        return "OUTCOME_MISMATCH", values, None, None
    if left.rate_denominator != right.rate_denominator:
        return "DENOMINATOR_MISMATCH", values, None, None
    if left.unit == "fraction" and not (0 <= left.value <= 1 and 0 <= right.value <= 1):
        return "FRACTION_OUT_OF_RANGE", values, None, None
    asked_scale = re.search(r"\bper\s+(\d+)\b", question, re.I)
    if asked_scale and left.rate_denominator is not None and int(asked_scale[1]) != left.rate_denominator:
        return "QUESTION_RATE_SCALE_MISMATCH", values, None, None
    if re.search(r"\bper\s+\d+\b", question, re.I) and (left.rate_denominator is None or right.rate_denominator is None):
        return "RATE_NORMALIZATION_NOT_REPORTED", values, None, None
    population = population_connection(question, values)
    if asked_direction is not None:
        if population["status"] == "MISMATCH":
            return "QUESTION_POPULATION_MISMATCH", values, population, None
        endpoint_question = terms(question) - {stem(word) for word in POPULATION}
        if endpoint_question and not (terms(left.endpoint) & endpoint_question):
            return "QUESTION_ENDPOINT_MISMATCH", values, population, None
        return None, values, population, None
    observed, endpoint = families(" ".join(obs_words(observation))), families(left.endpoint)
    if not observed:
        return "OBS_REQUIRED_FOR_QUALITATIVE_PROXY", values, population, None
    if not (observed & endpoint):
        return "OBS_ENDPOINT_FAMILY_MISMATCH", values, population, None
    target = target_connection(question, values)
    if target["status"] != "MATCHED":
        return "QUESTION_TARGET_MISMATCH", values, population, target
    return None, values, population, {"status": "FAMILY_ONLY_CAUSAL_NOT_ESTABLISHED",
                                      "observation_measure_families": sorted(observed),
                                      "source_endpoint_families": sorted(endpoint),
                                      "target_connection": target}


def retrieve_comparison_evidence(question: str, sentences: list[str], certificate: str = "", observation: str = "") -> dict[str, Any]:
    """Return one validated candidate, or hold when none or multiple are eligible."""
    if not all(isinstance(value, str) for value in (question, certificate, observation)):
        raise TypeError("question, certificate, and observation must be strings")
    if not isinstance(sentences, list) or not all(isinstance(sentence, str) for sentence in sentences):
        raise TypeError("sentences must be a list of strings")
    if certificate.strip():
        return {"status": "SKIPPED_CERTIFICATE_PRESENT", "indices": [], "comparisons": [], "reason": ["CERTIFICATE_PRESENT"]}
    accepted, rejected = [], []
    for index, sentence in enumerate(sentences):
        reason, values, population, proxy = inspect(question, observation, sentence)
        if reason:
            rejected.append(reason)
            continue
        accepted.append({"sentence_index": index, "endpoint_terms": sorted(terms(values[0].endpoint)),
                         "endpoint": values[0].endpoint, "rate_population": values[0].population,
                         "unit": values[0].unit, "rate_denominator": values[0].rate_denominator,
                         "measurements": [{"group": value.group, "value": value.value, "group_sample_size": value.group_sample_size} for value in values],
                         "population_connection": population, "question_direction": direction(question), "proxy": proxy})
    if len(accepted) == 1:
        return {"status": "FOUND", "indices": [accepted[0]["sentence_index"]], "comparisons": accepted, "reason": None}
    if len(accepted) > 1:
        return {"status": "AMBIGUOUS_MULTIPLE_COMPARISONS", "indices": [], "comparisons": [], "reason": ["MULTIPLE_ELIGIBLE_COMPARISONS"]}
    return {"status": "NO_ELIGIBLE_COMPARISON", "indices": [], "comparisons": [], "reason": rejected}
