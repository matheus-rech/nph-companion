"""Scoring helpers for the cognition battery.

The battery mirrors what the iNPH literature found most sensitive to CSF
removal: psychomotor speed and executive/attention tasks rather than memory
(Laidet 2015; Kanemoto 2021; Cai 2025 JMIR: one-back and Stroop improvements
predicted shunt outcome, combined digital cognition + gait AUC 0.92).

Tests implemented client side (raw metrics are sent here for scoring):
* Stroop colour-word (congruent vs incongruent blocks): interference = RT_incong - RT_cong
* Trail Making A and B (digital): completion time, errors, B - A and B/A
* One-back: hits, false alarms, d-prime, median RT
* Finger tapping (10 s): taps, inter tap interval CV
* Simple reaction time: median RT, lapses (> 500 ms)
* Verbal fluency (phonemic / semantic, 60 s): correct words
* Digit span forward / backward: longest correct sequence
* Manual entries: MMSE, MoCA, FAB, iNPHGS (Kubo), Hellstrom domains
"""
from __future__ import annotations

from math import erf, sqrt
from typing import Any

from scipy.stats import norm


def dprime(hits: int, misses: int, fas: int, crs: int) -> float | None:
    """Signal detection d' with log-linear correction."""
    n_sig = hits + misses
    n_noise = fas + crs
    if n_sig == 0 or n_noise == 0:
        return None
    hr = (hits + 0.5) / (n_sig + 1)
    far = (fas + 0.5) / (n_noise + 1)
    return float(norm.ppf(hr) - norm.ppf(far))


def score_cognition_session(tests: dict[str, Any]) -> dict[str, Any]:
    """Derive summary indices from raw test results.

    ``tests`` is a mapping test_name -> raw metrics dict as produced by the PWA.
    """
    out: dict[str, Any] = {}
    st = tests.get("stroop")
    if st:
        rt_c, rt_i = st.get("median_rt_congruent_ms"), st.get("median_rt_incongruent_ms")
        acc_c, acc_i = st.get("accuracy_congruent"), st.get("accuracy_incongruent")
        out["stroop"] = {
            "interference_ms": None if rt_c is None or rt_i is None else round(rt_i - rt_c, 0),
            "interference_ratio": None if not rt_c or rt_i is None else round(rt_i / rt_c, 2),
            "median_rt_incongruent_ms": rt_i,
            "accuracy_incongruent": acc_i,
            "accuracy_congruent": acc_c,
            "errors_incongruent": st.get("errors_incongruent"),
        }
    tmt = tests.get("tmt")
    if tmt:
        a, b = tmt.get("tmt_a_s"), tmt.get("tmt_b_s")
        out["tmt"] = {
            "tmt_a_s": a,
            "tmt_b_s": b,
            "b_minus_a_s": None if a is None or b is None else round(b - a, 1),
            "b_over_a": None if not a or b is None else round(b / a, 2),
            "errors_a": tmt.get("errors_a"),
            "errors_b": tmt.get("errors_b"),
            "tmt_a_over_150s_impaired": None if a is None else a > 150,
            "tmt_b_over_300s_impaired": None if b is None else b > 300,
        }
    ob = tests.get("one_back")
    if ob:
        d = dprime(int(ob.get("hits", 0)), int(ob.get("misses", 0)), int(ob.get("false_alarms", 0)),
                   int(ob.get("correct_rejections", 0)))
        out["one_back"] = {"d_prime": None if d is None else round(d, 2), "median_rt_ms": ob.get("median_rt_ms"),
                           "accuracy": ob.get("accuracy")}
    tap = tests.get("tapping")
    if tap:
        out["tapping"] = {"taps_10s": tap.get("taps"), "iti_cv_pct": tap.get("iti_cv_pct"),
                          "alternating_taps_10s": tap.get("alternating_taps")}
    rt = tests.get("reaction_time")
    if rt:
        out["reaction_time"] = {"median_rt_ms": rt.get("median_rt_ms"), "lapses": rt.get("lapses"),
                                "sd_ms": rt.get("sd_ms")}
    fl = tests.get("fluency")
    if fl:
        out["fluency"] = {"phonemic_words": fl.get("phonemic_words"), "semantic_words": fl.get("semantic_words"),
                          "semantic_under_15_impaired": None if fl.get("semantic_words") is None else fl["semantic_words"] < 15}
    ds = tests.get("digit_span")
    if ds:
        out["digit_span"] = {"forward": ds.get("forward"), "backward": ds.get("backward")}
    scales = tests.get("scales") or {}
    if scales:
        s: dict[str, Any] = {}
        for k in ("mmse", "moca", "fab", "inphgs_gait", "inphgs_cognition", "inphgs_urinary", "mrs"):
            if scales.get(k) is not None:
                s[k] = scales[k]
        if all(scales.get(k) is not None for k in ("inphgs_gait", "inphgs_cognition", "inphgs_urinary")):
            s["inphgs_total"] = int(scales["inphgs_gait"]) + int(scales["inphgs_cognition"]) + int(scales["inphgs_urinary"])
        if scales.get("mmse") is not None:
            s["mmse_under_24"] = scales["mmse"] < 24
        if scales.get("moca") is not None:
            s["moca_under_26"] = scales["moca"] < 26
        out["scales"] = s
    return out


def tap_test_cognitive_response(pre: dict[str, Any], post: dict[str, Any]) -> dict[str, Any]:
    """Percent change per metric where higher is better or lower is better."""
    higher_better = {
        ("one_back", "d_prime"), ("one_back", "accuracy"), ("tapping", "taps_10s"), ("tapping", "alternating_taps_10s"),
        ("fluency", "phonemic_words"), ("fluency", "semantic_words"), ("digit_span", "forward"), ("digit_span", "backward"),
        ("stroop", "accuracy_incongruent"), ("scales", "mmse"), ("scales", "moca"), ("scales", "fab"),
    }
    lower_better = {
        ("stroop", "median_rt_incongruent_ms"), ("stroop", "interference_ms"), ("tmt", "tmt_a_s"), ("tmt", "tmt_b_s"),
        ("one_back", "median_rt_ms"), ("reaction_time", "median_rt_ms"), ("tapping", "iti_cv_pct"),
        ("scales", "inphgs_total"), ("scales", "inphgs_cognition"),
    }
    changes: dict[str, Any] = {}
    improvements: list[float] = []
    for (test, metric) in higher_better | lower_better:
        a = (pre.get(test) or {}).get(metric)
        b = (post.get(test) or {}).get(metric)
        if a is None or b is None or a == 0:
            continue
        pct = (b - a) / abs(a) * 100.0
        improved = pct > 0 if (test, metric) in higher_better else pct < 0
        improvement_pct = abs(pct) if improved else -abs(pct)
        changes[f"{test}.{metric}"] = {"pre": a, "post": b, "change_pct": round(pct, 1),
                                       "improvement_pct": round(improvement_pct, 1)}
        improvements.append(improvement_pct)
    mean_impr = round(sum(improvements) / len(improvements), 1) if improvements else None
    # Composite executive/psychomotor index: Stroop incongruent RT, TMT-B, one-back d'
    key = [changes.get(k, {}).get("improvement_pct") for k in
           ("stroop.median_rt_incongruent_ms", "tmt.tmt_b_s", "one_back.d_prime", "one_back.median_rt_ms")]
    key = [k for k in key if k is not None]
    exec_index = round(sum(key) / len(key), 1) if key else None
    return {
        "changes": changes,
        "mean_improvement_pct": mean_impr,
        "executive_psychomotor_improvement_pct": exec_index,
        "responder_executive_10pct": None if exec_index is None else exec_index >= 10.0,
    }
