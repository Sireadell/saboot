// The checks Future AGI runs on every recorded case. They are plain code, so they need no AI key
// and give the same score every time. Each reads fields from the first step of the run.
const QUOTES = `import json
import re

def flat(s):
    s = s.lower()
    for a, b in [("\\u2018", "'"), ("\\u2019", "'"), ("\\u201c", '"'), ("\\u201d", '"'), ("\\u2010", "-"), ("\\u2011", "-"), ("\\u2012", "-"), ("\\u2013", "-"), ("\\u2014", "-"), ("\\u2015", "-"), ("\\u2212", "-"), ("\\u00a0", " ")]:
        s = s.replace(a, b)
    return re.sub(r"\\s+", " ", s).strip()
`;

export const evals = [
  {
    name: "every_quote_is_real",
    description: "Share of the quotes shown to the family that are in the named paper, word for word.",
    output_type: "percentage", pass_threshold: 1,
    mapping: { report: "saboot.report", papers: "saboot.papers" },
    code: `${QUOTES}
def evaluate(report, papers, **kwargs):
    pages = {}
    for p in json.loads(papers):
        pages[p["id"]] = [flat(t) for t in p["pages"]]
    shown = []
    for r in json.loads(report)["reasons"]:
        shown.append(r["reason"]["source"])
        for f in r["findings"]:
            shown.append(f["source"])
            if f.get("rebutted"):
                shown.append(f["rebutted"])
            if f.get("pulledBy"):
                shown.append(f["pulledBy"])
    for c in json.loads(report).get("calculations") or []:
        shown.extend(c["sources"])
    if len(shown) == 0:
        return {"score": 0.0, "reason": "No quotes were shown."}
    missing = [s["quote"] for s in shown if not any(flat(s["quote"]) in t for t in pages.get(s["paper"], []))]
    if len(missing) > 0:
        return {"score": 1.0 - len(missing) / len(shown), "reason": str(len(missing)) + " of " + str(len(shown)) + " quotes are not in the paper: " + missing[0][:200]}
    return {"score": 1.0, "reason": "All " + str(len(shown)) + " quotes are in the papers word for word."}
`,
  },
  {
    name: "no_firm_answer_without_proof",
    description: "A reason may only be called backed or contradicted when a quote that was not knocked out, or a sum on dates in the papers, supports it.",
    output_type: "pass_fail", pass_threshold: 0.5,
    mapping: { report: "saboot.report" },
    code: `import json

def evaluate(report, **kwargs):
    side = {"BACKED": "for_refusal", "CONTRADICTED": "against_refusal"}
    bad = []
    firm = 0
    data = json.loads(report)
    dates = any(c["what"] == "waiting" for c in data.get("calculations") or [])
    for r in data["reasons"]:
        want = side.get(r["verdict"]["status"])
        if want is None:
            continue
        firm = firm + 1
        if dates and "By the dates" in r["verdict"]["because"]:
            continue
        if not any(f["side"] == want and not f.get("rebutted") for f in r["findings"]):
            bad.append(r["reason"]["claim"])
    if len(bad) > 0:
        return {"score": 0.0, "reason": "Firm answer with no standing quote: " + bad[0][:200]}
    return {"score": 1.0, "reason": str(firm) + " firm answers, each with a standing quote."}
`,
  },
  {
    name: "agrees_with_the_real_decision",
    description: "1 when a firm answer matches what the court or ombudsman decided, 0.5 when Saboot says the case is open, 0 when it is firmly wrong.",
    output_type: "percentage", pass_threshold: 0.5,
    mapping: { report: "saboot.report", decided: "saboot.decided" },
    code: `import json

def evaluate(report, decided, **kwargs):
    if not decided:
        return None
    said = json.loads(report)["outlook"]
    won = decided != "REFUSED"
    text = "Saboot said " + said + ". The real decision was " + decided + "."
    if said == "STRONG":
        return {"score": 1.0 if won else 0.0, "reason": text}
    if said == "WEAK":
        return {"score": 0.0 if won else 1.0, "reason": text}
    return {"score": 0.5, "reason": text}
`,
  },
] as const;
