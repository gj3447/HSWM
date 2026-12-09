"""Post-hoc full-information diagnostic using the two archived forecasts for each file."""
from itertools import product

from export_feature import INVENTORY, TRAINING
from export_feature_data import DIR, NATURAL, pinned
from syntax_goal import need


def full_forecasts():
    sources = {}
    for pin in (TRAINING,INVENTORY):
        for row in pinned(DIR/(pin+".json"),pin)["rows"]:
            if len(row["forecasts"]) == 2:
                sources[row["sha"]] = {b:(r["prediction"]=="1",r["trace"]) for b,r in row["forecasts"].items()}
    for row in pinned(DIR/(NATURAL+".jsonld"),NATURAL)["cohort"]["audit"]:
        sources[row["sourceSha256"]] = {r["branch"]:(r["predictsPass"],r["lowerTrace"])
                                       for key,r in row["forecasts"].items() if key in ("fixed","fixedContextual")}
    return sources


def enumerate_routes(trial, forecasts):
    inputs = [row for row in trial["inputs"] if row["cohort"]!="warm"]
    need(set(forecasts) == {row["sha"] for row in inputs},"Missing paired delegate source")
    for extended in (False,True):
        def signature(row):
            return str(row["inside"]) + str(row["directFunction"] if extended else 0)
        groups=sorted({signature(row) for row in inputs})
        for picks in product(("bias","contextual"),repeat=len(groups)):
            route=dict(zip(groups,picks,strict=True))
            correct={k:0 for k in ("fit","primary","previous-node")}
            for r in inputs:
                pred,_ = forecasts[r["sha"]][route[signature(r)]]
                correct[r["cohort"]]+=pred==r["module"]
            yield dict(extended=extended,groups=groups,picks=list(picks),**correct)
