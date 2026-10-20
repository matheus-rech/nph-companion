"""brain4care style non-invasive intracranial pressure (ICP) waveform analytics.

The brain4care sensor records nanometric skull expansion per cardiac cycle; the
pulse morphology mirrors the invasive ICP pulse with three peaks:
P1 (percussion, arterial), P2 (tidal, compliance) and P3 (dicrotic).

Derived parameters:
* P2/P1 ratio: P2 amplitude / P1 amplitude (amplitudes measured from the pulse
  onset baseline). Ratio > 1 means P2 dominates: reduced intracranial compliance.
  Reported cut-offs: > 1.0 abnormal in the iNPH tap-test study (Vilela et al.,
  Neuropsychiatr Dis Treat 2023: positive tap test group had median P2/P1 > 1.0,
  most evident lying); Brasil et al. (Neurocrit Care 2025) found 0.8 (92%
  sensitivity) and 1.4 (90% specificity) useful bounds for intracranial
  hypertension.
* Time to peak (TTP): time from pulse onset to the dominant peak, normalised by
  the pulse duration. TTP >= 0.2-0.3 indicates a late peak (P2 dominant); 0.3
  had 92% specificity for intracranial hypertension in Brasil 2025.
* Pulse class (Brasil/Frigieri morphological classes): 1 = P1 > P2 (normal),
  2 = P1 ~= P2, 3 = P2 > P1, 4 = single rounded peak / P1 not identifiable.

Input can be a raw waveform (time, amplitude) exported from the brain4care
platform as CSV, or the summary values from the brain4care report.
"""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from typing import Any, Sequence

import numpy as np

from .jsonable import to_native
from scipy import signal

P2P1_NORMAL_MAX = 1.3   # green (preserved): P2/P1 up to this, inclusive
P2P1_HIGH = 1.5         # red (reduced): P2/P1 strictly above this
TTP_ABNORMAL = 0.20     # separate warning only — not part of the P2/P1 band


@dataclass
class PulseMeasure:
    onset_t: float
    duration_s: float
    p1_t: float | None
    p1_amp: float | None
    p2_t: float | None
    p2_amp: float | None
    p3_t: float | None
    p3_amp: float | None
    p2p1: float | None
    ttp: float | None
    pulse_class: int


@dataclass
class IcpResult:
    ok: bool
    n_pulses: int
    heart_rate_bpm: float | None
    p2p1_mean: float | None
    p2p1_median: float | None
    p2p1_sd: float | None
    ttp_mean: float | None
    ttp_sd: float | None
    class_distribution: dict[str, int]
    interpretation: str
    compliance_status: str
    flags: list[str] = field(default_factory=list)
    pulses: list[dict[str, Any]] = field(default_factory=list)
    mean_pulse: dict[str, list[float]] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return to_native(asdict(self))


def interpret(p2p1: float | None, ttp: float | None) -> tuple[str, str]:
    if p2p1 is None:
        return ("Insufficient pulses for a P2/P1 estimate.", "indeterminate")
    ttp_note = " Time-to-peak is also prolonged — worth a second look." if (ttp is not None and ttp >= TTP_ABNORMAL) else ""
    if p2p1 <= P2P1_NORMAL_MAX:
        return (f"P1-dominant pulse (P2/P1 up to 1.3): preserved intracranial compliance.{ttp_note}", "preserved")
    if p2p1 <= P2P1_HIGH:
        return ("P2/P1 1.3-1.5: borderline / mildly reduced compliance. In iNPH a P2/P1 above ~1.0, "
                "especially lying, was associated with a positive tap test.", "borderline")
    return ("P2-dominant pulse (P2/P1 above 1.5): reduced intracranial compliance.", "reduced")


def _detrend(x: np.ndarray, fs: float) -> np.ndarray:
    nyq = fs / 2
    b, a = signal.butter(2, [0.5 / nyq, min(15.0 / nyq, 0.99)], btype="band")
    return signal.filtfilt(b, a, x)


def analyze_waveform(t: Sequence[float], amp: Sequence[float], fs_hint: float | None = None,
                     max_pulses: int = 400) -> IcpResult:
    t = np.asarray(t, dtype=float)
    x = np.asarray(amp, dtype=float)
    flags: list[str] = []
    if t.size < 50 or x.size != t.size:
        return IcpResult(False, 0, None, None, None, None, None, None, {}, "Waveform too short.", "indeterminate",
                         ["Need at least 50 samples."])
    order = np.argsort(t)
    t, x = t[order], x[order]
    fs = fs_hint or float((t.size - 1) / max(t[-1] - t[0], 1e-6))
    if fs < 50:
        flags.append(f"Sample rate {fs:.0f} Hz is low for peak morphology (100 Hz or more recommended).")
    y = _detrend(x, fs)
    # --- pulse onsets: minima preceding the steepest upstroke ---------------------------------
    dy = np.gradient(y) * fs
    dist = int(0.4 * fs)  # max 150 bpm
    up_peaks, _ = signal.find_peaks(dy, distance=dist, prominence=np.percentile(dy, 90) * 0.4)
    if up_peaks.size < 3:
        return IcpResult(False, 0, None, None, None, None, None, None, {}, "Could not find cardiac pulses.",
                         "indeterminate", flags + ["Fewer than 3 pulses detected."])
    onsets = []
    for p in up_peaks:
        a = max(0, p - int(0.25 * fs))
        b = min(y.size - 1, p + int(0.30 * fs))
        trough = a + int(np.argmin(y[a:p + 1]))
        amp_range = float(y[trough:b + 1].max() - y[trough])
        # foot of the upstroke: last sample before the steepest slope that is still within 4% of the trough
        foot = trough
        thr = y[trough] + 0.04 * amp_range
        for k in range(p, trough - 1, -1):
            if y[k] <= thr:
                foot = k
                break
        onsets.append(foot)
    onsets = np.array(sorted(set(onsets)))
    ibi = np.diff(t[onsets])
    hr = float(60.0 / np.median(ibi)) if ibi.size else None
    pulses: list[PulseMeasure] = []
    classes = {"1": 0, "2": 0, "3": 0, "4": 0}
    seg_len = int(np.median(np.diff(onsets)))
    stack = []
    for i in range(len(onsets) - 1):
        a, b = onsets[i], onsets[i + 1]
        if b - a < 0.3 * fs or b - a > 2.0 * fs:
            continue
        seg = y[a:b] - y[a]
        dur = (b - a) / fs
        pm = _measure_pulse(seg, fs, t[a], dur)
        pulses.append(pm)
        classes[str(pm.pulse_class)] += 1
        if seg.size >= seg_len:
            stack.append(np.interp(np.linspace(0, seg.size - 1, seg_len), np.arange(seg.size), seg))
        if len(pulses) >= max_pulses:
            break
    vals = np.array([p.p2p1 for p in pulses if p.p2p1 is not None], dtype=float)
    ttps = np.array([p.ttp for p in pulses if p.ttp is not None], dtype=float)
    if vals.size >= 5:
        # trim outliers (artefacts)
        lo, hi = np.percentile(vals, [5, 95])
        vals = vals[(vals >= lo) & (vals <= hi)]
    p2p1_mean = float(vals.mean()) if vals.size else None
    p2p1_median = float(np.median(vals)) if vals.size else None
    p2p1_sd = float(vals.std()) if vals.size > 1 else None
    ttp_mean = float(ttps.mean()) if ttps.size else None
    ttp_sd = float(ttps.std()) if ttps.size > 1 else None
    if len(pulses) < 10:
        flags.append("Fewer than 10 usable pulses; brain4care reports use several minutes of recording.")
    interp, status = interpret(p2p1_mean, ttp_mean)
    mean_pulse: dict[str, list[float]] = {}
    if stack:
        mp = np.mean(np.array(stack), axis=0)
        mean_pulse = {"t": (np.arange(seg_len) / fs).round(4).tolist(), "amp": mp.round(4).tolist()}
    return IcpResult(
        ok=vals.size > 0,
        n_pulses=len(pulses),
        heart_rate_bpm=None if hr is None else round(hr, 1),
        p2p1_mean=None if p2p1_mean is None else round(p2p1_mean, 3),
        p2p1_median=None if p2p1_median is None else round(p2p1_median, 3),
        p2p1_sd=None if p2p1_sd is None else round(p2p1_sd, 3),
        ttp_mean=None if ttp_mean is None else round(ttp_mean, 3),
        ttp_sd=None if ttp_sd is None else round(ttp_sd, 3),
        class_distribution=classes,
        interpretation=interp,
        compliance_status=status,
        flags=flags,
        pulses=[asdict(p) for p in pulses[:60]],
        mean_pulse=mean_pulse,
    )


def _measure_pulse(seg: np.ndarray, fs: float, onset_t: float, dur: float) -> PulseMeasure:
    """Locate P1, P2, P3 on one pulse (baseline subtracted).

    Candidates are local maxima plus "shoulders" (concave bends where the slope
    briefly flattens), because P1 or P2 is often buried in the flank of the other.
    P1 is the first candidate of meaningful amplitude in the first third of the
    pulse, P2 the largest candidate after P1 within 60% of the pulse, P3 the next
    candidate after P2.
    """
    n = seg.size
    win = max(5, int(0.03 * fs) | 1)
    sm = signal.savgol_filter(seg, win, 2) if n > win else seg.copy()
    rng_amp = float(sm.max() - sm.min()) + 1e-9
    peaks, _ = signal.find_peaks(sm, prominence=0.02 * rng_amp)
    d1 = np.gradient(sm)
    d2 = np.gradient(d1)
    # shoulders: local minima of the slope while still rising or gently falling (|d1| small), concave (d2 < 0)
    sh, _ = signal.find_peaks(-d2, prominence=0.15 * (np.abs(d2).max() + 1e-12))
    shoulders = [int(c) for c in sh if sm[c] >= 0.25 * rng_amp]
    cands = sorted(set(peaks.tolist()) | set(shoulders))
    cands = [c for c in cands if 0.02 * n <= c <= 0.75 * n and sm[c] >= 0.20 * rng_amp]
    merged: list[int] = []
    for c in cands:
        if merged and (c - merged[-1]) < 0.04 * fs:
            if sm[c] > sm[merged[-1]]:
                merged[-1] = c
        else:
            merged.append(c)
    cands = merged
    dominant = int(np.argmax(sm[: max(4, int(0.75 * n))]))
    ttp = round(float(dominant / n), 3)
    if not cands:
        return PulseMeasure(onset_t, dur, None, None, float(dominant / fs), float(sm[dominant]), None, None, None, ttp, 4)
    p1 = next((c for c in cands if c <= 0.35 * n), None)
    later = [c for c in cands if p1 is not None and c > p1 + 0.04 * fs and c <= 0.62 * n]
    p2 = max(later, key=lambda c: sm[c]) if later else None
    p3 = next((c for c in cands if p2 is not None and c > p2 + 0.04 * fs), None)
    if p1 is not None and p2 is None and len(cands) == 1:
        # Single peak: it is the dominant wave. If it peaks late (> 25%) treat it as P2 dominant (class 4).
        if p1 > 0.25 * n:
            p2, p1 = p1, None
    amp = lambda i: None if i is None else float(sm[i])  # noqa: E731
    ratio = None
    if p1 is not None and p2 is not None and sm[p1] > 0:
        ratio = float(sm[p2] / sm[p1])
    if ratio is None:
        cls = 4
    elif ratio < 0.95:
        cls = 1
    elif ratio <= 1.05:
        cls = 2
    else:
        cls = 3
    return PulseMeasure(onset_t, dur, None if p1 is None else p1 / fs, amp(p1), None if p2 is None else p2 / fs,
                        amp(p2), None if p3 is None else p3 / fs, amp(p3), None if ratio is None else round(ratio, 3),
                        ttp, cls)


def summarize_manual(p2p1: float | None, ttp: float | None) -> dict[str, Any]:
    interp, status = interpret(p2p1, ttp)
    return {"p2p1": p2p1, "ttp": ttp, "interpretation": interp, "compliance_status": status}


def synthetic_waveform(p2p1: float = 0.8, hr_bpm: float = 70.0, duration_s: float = 60.0, fs: float = 200.0,
                       seed: int = 0, noise: float = 0.02) -> tuple[np.ndarray, np.ndarray]:
    """Three-peak ICP-like pulse train for tests and demos."""
    rng = np.random.default_rng(seed)
    t = np.arange(0, duration_s, 1.0 / fs)
    period = 60.0 / hr_bpm
    x = np.zeros_like(t)
    phase = (t % period) / period
    # Gaussian bumps for P1, P2, P3 at ~12%, 30%, 50% of the pulse
    def bump(c: float, w: float, a: float) -> np.ndarray:
        return a * np.exp(-0.5 * ((phase - c) / w) ** 2)

    env = lambda c: np.exp(-1.2 * c)  # noqa: E731
    x = (bump(0.12, 0.045, 1.0 / env(0.12)) + bump(0.30, 0.06, p2p1 / env(0.30))
         + bump(0.50, 0.06, 0.55 * min(p2p1, 1.0) / env(0.50)))
    # exponential diastolic decay envelope
    x *= np.exp(-1.2 * phase)
    x += 0.3 * np.sin(2 * np.pi * 0.25 * t)  # respiratory drift
    x += rng.normal(0, noise, t.size)
    return t, x
