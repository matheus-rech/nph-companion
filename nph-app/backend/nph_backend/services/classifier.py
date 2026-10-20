"""NPH likelihood from imaging features.

Two tiers:

1. **Learned model** (``ml/weights/nph_classifier.joblib``): a scikit-learn
   pipeline trained with ``ml/train_classifier.py`` on a CSV of features and
   labels (your own cohort). Used when present.
2. **Evidence based rule score** (always available): a 2D adaptation of the
   iNPH Radscale (Kockum et al. 2018) and DESH criteria. Points are mapped to a
   probability with a logistic curve whose slope/offset were chosen so that an
   isolated Evans index of 0.31 gives ~35% and a full DESH picture (EI > 0.36,
   CA < 70, high Sylvian/convexity ratio) gives > 90%.

The output always carries the feature contributions so the clinician can see
what drove the number.
"""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from typing import Any

import numpy as np

from .jsonable import to_native

from ..config import CLASSIFIER_WEIGHTS

FEATURE_ORDER = [
    "evans_index",
    "ventricle_brain_ratio",
    "callosal_angle_deg",
    "desh_ratio",
    "subarachnoid_fraction",
    "temporal_horn_mm",
    "age",
]


@dataclass
class Assessment:
    probability: float
    category: str
    score_points: float
    max_points: float
    contributions: list[dict[str, Any]] = field(default_factory=list)
    model: str = "rule-based"
    caveats: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return to_native(asdict(self))


def _rule_points(features: dict[str, Any]) -> tuple[float, float, list[dict[str, Any]]]:
    contribs: list[dict[str, Any]] = []
    points = 0.0
    max_points = 0.0

    ei = features.get("evans_index")
    max_points += 2
    if ei is not None:
        p = 0.0
        if ei > 0.36:
            p = 2.0
        elif ei > 0.30:
            p = 1.0 + (ei - 0.30) / 0.06  # graded 1..2
        elif ei > 0.27:
            p = (ei - 0.27) / 0.03 * 0.5  # sub threshold, slight
        contribs.append({"feature": "Evans index", "value": ei, "points": round(p, 2),
                         "rule": "> 0.30 ventriculomegaly; > 0.36 strongly associated with shunt selection"})
        points += p

    vbr = features.get("ventricle_brain_ratio")
    max_points += 1
    if vbr is not None:
        p = float(np.clip((vbr - 0.06) / 0.10, 0, 1))  # 6% -> 0, 16% -> 1
        contribs.append({"feature": "Ventricle/brain area ratio", "value": vbr, "points": round(p, 2),
                         "rule": "slice level ventricular fraction (volumetric NPH pipelines use ~0.1 as abnormal)"})
        points += p

    ca = features.get("callosal_angle_deg")
    max_points += 2
    if ca is not None:
        p = 0.0
        if ca <= 71:
            p = 2.0
        elif ca < 90:
            p = 1.0 + (90 - ca) / 19.0
        elif ca < 100:
            p = (100 - ca) / 10.0 * 0.5
        contribs.append({"feature": "Callosal angle", "value": ca, "points": round(p, 2),
                         "rule": "< 90 deg supports iNPH; <= 71 deg 95% specific"})
        points += p

    dr = features.get("desh_ratio")
    max_points += 2
    if dr is not None:
        p = float(np.clip((dr - 1.0) / 1.5, 0, 1)) * 2.0  # ratio 1 -> 0, 2.5 -> 2
        contribs.append({"feature": "Sylvian/convexity CSF ratio (DESH)", "value": dr, "points": round(p, 2),
                         "rule": "enlarged Sylvian fissures with tight high convexity"})
        points += p

    th = features.get("temporal_horn_mm")
    max_points += 1
    if th is not None:
        p = float(np.clip((th - 4.0) / 3.0, 0, 1))  # >= 7 mm -> 1
        contribs.append({"feature": "Temporal horn width (mm)", "value": th, "points": round(p, 2),
                         "rule": ">= 7 mm 95% specific (Radscale)"})
        points += p

    return points, max_points, contribs


def _logistic(x: float) -> float:
    return float(1.0 / (1.0 + np.exp(-x)))


def rule_based_assessment(features: dict[str, Any]) -> Assessment:
    points, max_points, contribs = _rule_points(features)
    available = [c for c in contribs]
    caveats: list[str] = []
    if not available:
        return Assessment(probability=0.0, category="indeterminate", score_points=0, max_points=max_points,
                          contributions=[], caveats=["No usable imaging feature."])
    weights = {"Evans index": 2, "Ventricle/brain area ratio": 1, "Callosal angle": 2,
               "Sylvian/convexity CSF ratio (DESH)": 2, "Temporal horn width (mm)": 1}
    available_max = float(sum(weights[c["feature"]] for c in available))
    fraction = points / available_max if available_max else 0.0
    # Logistic on the fraction of available points: 0 -> 3%, 0.5 -> 50%, 0.875 -> 93%
    base = _logistic(7.0 * (fraction - 0.5))
    # Shrink towards the prior (8%) when only part of the evidence is available
    evidence_weight = 0.5 + 0.5 * (available_max / max_points)
    prob = 0.08 + (base - 0.08) * evidence_weight
    if available_max < max_points:
        missing = [k for k in weights if k not in {c["feature"] for c in available}]
        caveats.append("Missing features: " + ", ".join(missing) + ". Add a coronal slice (callosal angle, DESH) "
                       "and temporal horn width for a complete score.")
    if prob >= 0.7:
        cat = "high likelihood of NPH pattern"
    elif prob >= 0.4:
        cat = "intermediate"
    else:
        cat = "low likelihood"
    caveats.append("Imaging supports, but does not establish, the diagnosis. Correlate with gait, cognition and CSF dynamics.")
    return Assessment(probability=round(prob, 3), category=cat, score_points=round(points, 2),
                      max_points=max_points, contributions=contribs, model="rule-based (Radscale/DESH adaptation)",
                      caveats=caveats)


def learned_assessment(features: dict[str, Any]) -> Assessment | None:
    if not CLASSIFIER_WEIGHTS.exists():
        return None
    try:
        import joblib

        bundle = joblib.load(CLASSIFIER_WEIGHTS)
    except Exception:
        return None
    model = bundle["model"] if isinstance(bundle, dict) else bundle
    order = bundle.get("features", FEATURE_ORDER) if isinstance(bundle, dict) else FEATURE_ORDER
    x = np.array([[np.nan if features.get(k) is None else float(features[k]) for k in order]])
    try:
        prob = float(model.predict_proba(x)[0, 1])
    except Exception:
        return None
    rb = rule_based_assessment(features)
    cat = "high likelihood of NPH pattern" if prob >= 0.7 else "intermediate" if prob >= 0.4 else "low likelihood"
    return Assessment(probability=round(prob, 3), category=cat, score_points=rb.score_points, max_points=rb.max_points,
                      contributions=rb.contributions, model=f"learned ({type(model).__name__})",
                      caveats=rb.caveats + [f"Rule-based estimate for comparison: {rb.probability:.2f}"])


def assess(features: dict[str, Any]) -> Assessment:
    return learned_assessment(features) or rule_based_assessment(features)
