"""Authored contrast probes for the local NLI comparator. These are not scientific labels."""

# Premise plus three hypotheses in the order entailment, contradiction, neutral.
PROBES = (
    ("role-order", "During the final, Ada defeated Ben.",
     ("In the final Ben was beaten by Ada.", "Ben defeated Ada in the same final.", "Ada trained longer than Ben.")),
    ("quantity", "Both counters measured the same trip. The red counter recorded thirty arrivals and the blue counter recorded ten.",
     ("The red counter recorded more arrivals on that trip.", "The red and blue counts were equal for that trip.", "The red counter was more accurate.")),
    ("conditional", "The report predicts that a fare cut would increase ridership if the route stays open.",
     ("The report forecasts a conditional rise in ridership.", "The report makes no forecast about ridership.", "Ridership actually increased after the fare cut.")),
    ("composite", "Eight boxes contained a pen or a ruler. Exactly two of those boxes contained a ruler.",
     ("Two of the eight boxes contained a ruler.", "All eight boxes contained a ruler.", "Exactly six of the boxes contained a pen.")),
    ("same-scope", "The east gate remained closed for all of Monday. The west gate was open.",
     ("The east gate was closed at noon on Monday.", "The east gate was open at noon on Monday.", "The east gate was open on Tuesday.")),
    ("association", "Among the surveyed shops, those with awnings had higher sales. The investigation did not test the cause.",
     ("In the survey awnings and sales were associated.", "The investigation tested what caused the difference.", "Installing an awning increases a shop's sales.")),
)


def probe(model, score):
    if model is None:
        return {"status": "NOT_RUN", "calls": 0}
    rows = []
    for family, premise, hypotheses in PROBES:
        for gold, hypothesis in zip(("entailment", "contradiction", "neutral"), hypotheses, strict=True):
            observation = score(model, premise, hypothesis)
            prediction = max(("entailment", "contradiction", "neutral"), key=observation.get)
            rows.append({"family":family, "reference":gold, "argmax":prediction,
                         "scores":observation, "correct":prediction==gold and not observation["truncated"]})
    return {"status":"SCORED", "calls":len(rows), "casesCorrect":sum(r["correct"] for r in rows),
            "familiesAllCorrect":sum(all(r["correct"] for r in rows if r["family"]==f) for f,_,_ in PROBES),
            "falseHighContradictions":sum(r["reference"]!="contradiction" and r["scores"]["contradiction"]>=0.80
                                         for r in rows), "rows":rows}
