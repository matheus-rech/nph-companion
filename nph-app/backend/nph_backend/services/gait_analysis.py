"""Timed Up and Go (TUG) analysis from a phone carried in the front trouser pocket.

Protocol assumed (3 m TUG, Podsiadlo & Richardson 1991):
seated (still >= 2 s) -> stand up -> walk 3 m -> turn 180 deg -> walk back ->
turn -> sit down -> still.

Signals: accelerometer including gravity (m/s^2) and gyroscope (deg/s) in the
phone frame, at whatever rate the phone delivers (typically 50-100 Hz on iOS
and Android DeviceMotion). Orientation of the phone in the pocket is unknown
and is handled with orientation free features:

* thigh inclination angle theta(t): angle between the low-pass gravity vector and
  the gravity vector recorded while seated. It goes from ~0 deg (seated, thigh
  horizontal) to ~60-90 deg (standing, thigh vertical). Sit-to-stand and
  sit-down are the two monotonic transitions of theta.
* vertical angular rate: gyroscope projected onto the standing gravity direction.
  Turns are sustained yaw with ~180 deg of integrated rotation.
* step impacts: band-passed acceleration magnitude, peaks = steps.

The design follows the smartphone TUG literature (Milosevic 2013; Beyea 2017;
GeoTecINIT tug-automation 2024; MDPI Electronics 2025 adaptive segmentation) and
returns phase timings plus the spatiotemporal indicators that respond to CSF
drainage in iNPH (gait speed, cadence, step count, en bloc turning).
"""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from typing import Any, Sequence

import numpy as np

from .jsonable import to_native
from scipy import signal

FS = 50.0  # internal resampling rate


@dataclass
class Phase:
    name: str
    start: float
    end: float

    @property
    def duration(self) -> float:
        return self.end - self.start


@dataclass
class TugResult:
    ok: bool
    total_time_s: float | None
    phases: list[dict[str, Any]]
    steps_total: int
    cadence_steps_per_min: float | None
    step_time_cv: float | None
    turn1_steps: int
    turn2_steps: int
    turn1_duration_s: float | None
    turn2_duration_s: float | None
    sit_to_stand_s: float | None
    walk_out_s: float | None
    walk_back_s: float | None
    sit_down_s: float | None
    gait_speed_m_s: float | None
    stride_regularity: float | None
    walkway_m: float
    sample_rate_hz: float
    duration_s: float
    flags: list[str] = field(default_factory=list)
    indicators: dict[str, Any] = field(default_factory=dict)
    series: dict[str, list[float]] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return to_native(asdict(self))


def _butter(sig: np.ndarray, cutoff: float | tuple[float, float], fs: float, btype: str, order: int = 2) -> np.ndarray:
    nyq = fs / 2.0
    if isinstance(cutoff, tuple):
        wn = (cutoff[0] / nyq, min(cutoff[1] / nyq, 0.99))
    else:
        wn = min(cutoff / nyq, 0.99)
    b, a = signal.butter(order, wn, btype=btype)
    if sig.ndim == 1:
        return signal.filtfilt(b, a, sig, padlen=min(len(sig) - 1, 3 * max(len(a), len(b))))
    return np.column_stack([signal.filtfilt(b, a, sig[:, i], padlen=min(len(sig) - 1, 3 * max(len(a), len(b))))
                            for i in range(sig.shape[1])])


def resample(samples: Sequence[dict[str, float]], fs: float = FS) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return (t, acc[N,3], gyro[N,3]) on a uniform grid."""
    t = np.array([s["t"] for s in samples], dtype=float)
    acc = np.array([[s["ax"], s["ay"], s["az"]] for s in samples], dtype=float)
    gyr = np.array([[s.get("gx", 0.0), s.get("gy", 0.0), s.get("gz", 0.0)] for s in samples], dtype=float)
    order = np.argsort(t, kind="stable")
    t, acc, gyr = t[order], acc[order], gyr[order]
    keep = np.concatenate([[True], np.diff(t) > 1e-4])
    t, acc, gyr = t[keep], acc[keep], gyr[keep]
    t = t - t[0]
    grid = np.arange(0, t[-1], 1.0 / fs)
    acc_r = np.column_stack([np.interp(grid, t, acc[:, i]) for i in range(3)])
    gyr_r = np.column_stack([np.interp(grid, t, gyr[:, i]) for i in range(3)])
    return grid, acc_r, gyr_r


def _unit(v: np.ndarray) -> np.ndarray:
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-9)


def _segments(mask: np.ndarray) -> list[tuple[int, int]]:
    """Contiguous True runs as (start, end_exclusive)."""
    if mask.size == 0:
        return []
    d = np.diff(np.concatenate([[0], mask.astype(int), [0]]))
    starts = np.nonzero(d == 1)[0]
    ends = np.nonzero(d == -1)[0]
    return list(zip(starts.tolist(), ends.tolist()))


def analyze_tug(samples: Sequence[dict[str, float]], walkway_m: float = 3.0,
                gyro_units: str = "deg/s", include_series: bool = True) -> TugResult:
    """Full TUG segmentation. ``samples`` are dicts with t, ax, ay, az, gx, gy, gz."""
    flags: list[str] = []
    if len(samples) < 40:
        return TugResult(False, None, [], 0, None, None, 0, 0, None, None, None, None, None, None, None, None,
                         walkway_m, 0.0, 0.0, ["Too few samples (need at least 40)."])
    raw_t = np.array([s["t"] for s in samples], dtype=float)
    raw_fs = float((len(raw_t) - 1) / max(raw_t[-1] - raw_t[0], 1e-6))
    if raw_fs < 20:
        flags.append(f"Low sensor rate ({raw_fs:.0f} Hz); phase timing is less precise.")
    t, acc, gyr = resample(samples)
    if gyro_units == "rad/s":
        gyr = np.degrees(gyr)
    n = len(t)
    duration = float(t[-1])
    if duration < 4:
        return TugResult(False, None, [], 0, None, None, 0, 0, None, None, None, None, None, None, None, None,
                         walkway_m, raw_fs, duration, ["Recording shorter than 4 s."])

    # --- gravity and thigh inclination ---------------------------------------------------
    grav = _butter(acc, 0.5, FS, "low")
    u = _unit(grav)
    n_sit = int(min(1.0 * FS, n // 8))
    u_sit = _unit(u[:n_sit].mean(axis=0))
    theta = np.degrees(np.arccos(np.clip(u @ u_sit, -1, 1)))  # 0 = seated posture
    theta_s = _butter(theta, 2.0, FS, "low")
    # Standing angle: upper part of the theta distribution during the middle of the record.
    mid = theta_s[int(n * 0.25): int(n * 0.75)] if n > 100 else theta_s
    theta_stand = float(np.percentile(mid, 85))
    theta_sit = float(np.percentile(theta_s[:n_sit], 50))
    if theta_stand - theta_sit < 25:
        flags.append("Small posture change between seated and standing; phone may not be in a trouser pocket.")
    mid_level = theta_sit + 0.5 * (theta_stand - theta_sit)
    lo_level = theta_sit + 0.08 * (theta_stand - theta_sit)
    hi_level = theta_sit + 0.85 * (theta_stand - theta_sit)

    # --- sit to stand ------------------------------------------------------------------
    above_mid = theta_s > mid_level
    segs = _segments(above_mid)
    segs = [s for s in segs if (s[1] - s[0]) / FS > 1.0]
    if not segs:
        return TugResult(False, None, [], 0, None, None, 0, 0, None, None, None, None, None, None, None, None,
                         walkway_m, raw_fs, duration, flags + ["No standing period found."])
    up_idx, down_idx = segs[0][0], segs[-1][1]  # first rise through mid level, last fall below it
    # sit-to-stand start: walk back from the crossing until theta is near seated level
    i = up_idx
    while i > 0 and theta_s[i] > lo_level:
        i -= 1
    sts_start = i
    j = up_idx
    while j < n - 1 and theta_s[j] < hi_level:
        j += 1
    sts_end = j
    # sit-down: from last fall through hi level to settle near the seated level
    k = down_idx
    while k > 0 and theta_s[k] < hi_level:
        k -= 1
    sd_start = k
    m = down_idx
    while m < n - 1 and theta_s[m] > lo_level:
        m += 1
    sd_end = m
    # settle: extend while movement energy is still high (up to 1.5 s)
    acc_mag = np.linalg.norm(acc, axis=1)
    dyn = _butter(acc_mag - acc_mag.mean(), (0.5, 8.0), FS, "band")
    env = _butter(np.abs(dyn), 2.0, FS, "low")
    quiet = np.percentile(env[:n_sit], 90) * 2 + 0.15
    limit = min(n - 1, sd_end + int(1.5 * FS))
    while sd_end < limit and env[sd_end] > quiet:
        sd_end += 1

    # --- turns ---------------------------------------------------------------------
    u_stand = _unit(u[sts_end:sd_start].mean(axis=0)) if sd_start > sts_end + 5 else u_sit
    yaw = _butter(gyr @ u_stand, 1.5, FS, "low")  # deg/s about the vertical axis
    ay = np.abs(yaw)
    strong = ay > 25
    turns: list[tuple[int, int, float]] = []
    for s0, s1 in _segments(strong):
        a, b = s0, s1
        while a > 0 and ay[a - 1] > 10:
            a -= 1
        while b < n and ay[b] > 10:
            b += 1
        turns.append((a, b, 0.0))
    # merge close segments
    merged: list[list[float]] = []
    for a, b, _ in turns:
        if merged and a - merged[-1][1] < 0.3 * FS:
            merged[-1][1] = b
        else:
            merged.append([a, b, 0.0])
    cand = []
    for a, b, _ in merged:
        a, b = int(a), int(b)
        ang = float(abs(np.sum(yaw[a:b]) / FS))
        if ang >= 90 and a >= sts_start:
            cand.append((a, b, ang))
    # keep turns inside the walking window, ordered in time; take the two largest, then re-order
    inside = [c for c in cand if c[0] >= sts_end - int(0.5 * FS) and c[1] <= sd_end + int(0.5 * FS)]
    inside.sort(key=lambda c: -c[2])
    picked = sorted(inside[:2], key=lambda c: c[0])
    turn1 = picked[0] if picked else None
    turn2 = picked[1] if len(picked) > 1 else None
    if turn1 is None:
        flags.append("No 180 degree turn detected; check that the gyroscope was recorded.")

    # --- steps ---------------------------------------------------------------------------
    step_band = _butter(acc_mag - acc_mag.mean(), (0.7, 3.5), FS, "band")
    w0, w1 = sts_end, sd_start
    if w1 <= w0 + 5:
        flags.append("Walking window is empty.")
        w0, w1 = sts_start, sd_end
    seg_sig = step_band[w0:w1]
    prom = max(0.25, 0.4 * float(np.std(seg_sig)))
    peaks, _ = signal.find_peaks(seg_sig, distance=int(0.35 * FS), prominence=prom)
    peaks = peaks + w0
    step_times = t[peaks]
    steps_total = int(len(peaks))
    walk_dur = (w1 - w0) / FS
    cadence = steps_total / walk_dur * 60.0 if walk_dur > 0 and steps_total else None
    step_cv = None
    if steps_total >= 4:
        d = np.diff(step_times)
        step_cv = float(np.std(d) / np.mean(d) * 100.0) if np.mean(d) > 0 else None

    def steps_in(a: int | None, b: int | None) -> int:
        if a is None or b is None:
            return 0
        return int(np.sum((peaks >= a) & (peaks < b)))

    turn1_steps = steps_in(turn1[0], turn1[1]) if turn1 else 0
    turn2_steps = steps_in(turn2[0], turn2[1]) if turn2 else 0

    # stride regularity from autocorrelation of the walking accel (Moe-Nilssen)
    stride_reg = None
    if walk_dur > 3 and steps_total >= 4:
        x = seg_sig - seg_sig.mean()
        ac = np.correlate(x, x, mode="full")[len(x) - 1:]
        ac = ac / max(ac[0], 1e-9)
        lo, hi = int(0.8 * FS), int(2.0 * FS)
        if hi < len(ac):
            stride_reg = float(np.max(ac[lo:hi]))

    # --- phases -----------------------------------------------------------------------
    phases: list[Phase] = [Phase("sit_to_stand", t[sts_start], t[sts_end])]
    walk_out_end = turn1[0] if turn1 else sd_start
    phases.append(Phase("walk_out", t[sts_end], t[walk_out_end]))
    if turn1:
        phases.append(Phase("turn_1", t[turn1[0]], t[min(turn1[1], n - 1)]))
        wb_start = min(turn1[1], n - 1)
        wb_end = turn2[0] if turn2 else sd_start
        if wb_end > wb_start:
            phases.append(Phase("walk_back", t[wb_start], t[wb_end]))
        if turn2:
            phases.append(Phase("turn_2", t[turn2[0]], t[min(turn2[1], n - 1)]))
    phases.append(Phase("sit_down", t[sd_start], t[sd_end]))
    total = float(t[sd_end] - t[sts_start])

    walk_out = next((p.duration for p in phases if p.name == "walk_out"), None)
    walk_back = next((p.duration for p in phases if p.name == "walk_back"), None)
    gait_speed = walkway_m / walk_out if walk_out and walk_out > 0.5 else None

    indicators = {
        "tug_over_12s_fall_risk": total > 12.0,
        "tug_over_13_5s_high_fall_risk": total > 13.5,
        "en_bloc_turning": (turn1_steps >= 3) if turn1 else None,
        "low_cadence_under_100": (cadence is not None and cadence < 100),
        "slow_gait_under_0_8_m_s": (gait_speed is not None and gait_speed < 0.8),
        "high_step_variability_cv_over_10": (step_cv is not None and step_cv > 10),
    }
    if total < 3 or total > 120:
        flags.append("Total time outside plausible range; inspect the recording.")
        ok = False
    else:
        ok = True
    series: dict[str, list[float]] = {}
    if include_series:
        step_ds = max(1, int(FS / 25))
        series = {
            "t": t[::step_ds].round(3).tolist(),
            "theta": theta_s[::step_ds].round(2).tolist(),
            "yaw": yaw[::step_ds].round(2).tolist(),
            "step_signal": step_band[::step_ds].round(3).tolist(),
            "step_times": step_times.round(3).tolist(),
        }
    return TugResult(
        ok=ok,
        total_time_s=round(total, 2),
        phases=[{"name": p.name, "start": round(p.start, 2), "end": round(p.end, 2), "duration": round(p.duration, 2)}
                for p in phases],
        steps_total=steps_total,
        cadence_steps_per_min=None if cadence is None else round(cadence, 1),
        step_time_cv=None if step_cv is None else round(step_cv, 1),
        turn1_steps=turn1_steps,
        turn2_steps=turn2_steps,
        turn1_duration_s=None if not turn1 else round((turn1[1] - turn1[0]) / FS, 2),
        turn2_duration_s=None if not turn2 else round((turn2[1] - turn2[0]) / FS, 2),
        sit_to_stand_s=round(phases[0].duration, 2),
        walk_out_s=None if walk_out is None else round(walk_out, 2),
        walk_back_s=None if walk_back is None else round(walk_back, 2),
        sit_down_s=round(phases[-1].duration, 2),
        gait_speed_m_s=None if gait_speed is None else round(gait_speed, 2),
        stride_regularity=None if stride_reg is None else round(stride_reg, 2),
        walkway_m=walkway_m,
        sample_rate_hz=round(raw_fs, 1),
        duration_s=round(duration, 2),
        flags=flags,
        indicators=indicators,
        series=series,
    )


def tap_test_response(pre: dict[str, Any], post: dict[str, Any]) -> dict[str, Any]:
    """Compare two TUG results (before and after CSF removal).

    Positive response criteria commonly used: >= 10% reduction of TUG time
    (Ishikawa 2016; Yamada 2019 also use >= 5 s), >= 20% improvement in gait
    speed or step count on the 10 m walk (Japanese guidelines, 3rd ed.).
    """
    out: dict[str, Any] = {}
    for key in ("total_time_s", "steps_total", "cadence_steps_per_min", "gait_speed_m_s", "turn1_steps"):
        a, b = pre.get(key), post.get(key)
        if a is None or b is None or a == 0:
            continue
        change = (b - a) / a * 100.0
        out[key] = {"pre": a, "post": b, "change_pct": round(change, 1)}
    tt = out.get("total_time_s")
    st = out.get("steps_total")
    tug_pos = tt is not None and tt["change_pct"] <= -10.0
    tug_5s = tt is not None and (tt["pre"] - tt["post"]) >= 5.0
    steps_pos = st is not None and st["change_pct"] <= -20.0
    out["responder_tug_10pct"] = bool(tug_pos)
    out["responder_tug_5s"] = bool(tug_5s)
    out["responder_steps_20pct"] = bool(steps_pos)
    out["responder"] = bool(tug_pos or tug_5s or steps_pos)
    return to_native(out)


def synthetic_tug(total_walk_s: float = 4.0, cadence: float = 100.0, turn_s: float = 2.0, fs: float = 100.0,
                  seed: int = 0, noise: float = 0.15, phone_rotation: tuple[float, float, float] = (0.4, -0.7, 1.1)) -> list[dict[str, float]]:
    """Generate a plausible pocket-phone TUG recording for tests and demos.

    The phone frame is rotated arbitrarily with respect to the thigh frame so the
    analysis has to be orientation free.
    """
    rng = np.random.default_rng(seed)
    t_sit0, t_sts, t_walk1, t_turn1, t_walk2, t_turn2, t_sd, t_sit1 = 2.0, 1.5, total_walk_s, turn_s, total_walk_s, turn_s * 0.9, 1.6, 2.0
    edges = np.cumsum([0, t_sit0, t_sts, t_walk1, t_turn1, t_walk2, t_turn2, t_sd, t_sit1])
    t = np.arange(0, edges[-1], 1.0 / fs)
    thigh = np.zeros_like(t)  # 0 = horizontal (seated), 1 = vertical (standing)
    for i, ti in enumerate(t):
        if ti < edges[1]:
            thigh[i] = 0
        elif ti < edges[2]:
            thigh[i] = 0.5 - 0.5 * np.cos(np.pi * (ti - edges[1]) / t_sts)
        elif ti < edges[6]:
            thigh[i] = 1
        elif ti < edges[7]:
            thigh[i] = 0.5 + 0.5 * np.cos(np.pi * (ti - edges[6]) / t_sd)
        else:
            thigh[i] = 0
    ang = thigh * np.radians(80)  # thigh elevation from horizontal
    # thigh frame: x forward (along the thigh), y lateral, z up when standing... gravity in thigh frame
    g = 9.81
    acc_thigh = np.column_stack([-g * np.sin(ang), np.zeros_like(t), -g * np.cos(ang)])
    gyro_thigh = np.zeros((len(t), 3))
    walking = ((t >= edges[2]) & (t < edges[6]))
    step_f = cadence / 60.0
    impact = 1.8 * np.sin(2 * np.pi * step_f * t) + 0.6 * np.sin(4 * np.pi * step_f * t + 0.3)
    acc_thigh[walking, 2] += impact[walking]
    acc_thigh[walking, 0] += 0.4 * np.sin(2 * np.pi * step_f * t[walking] + 1.0)
    # thigh pitch swing during walking
    gyro_thigh[walking, 1] = 40 * np.cos(2 * np.pi * step_f * t[walking])
    # turns about the vertical axis (x, along the thigh, is vertical when standing): 180 deg each
    for a, b in ((edges[3], edges[4]), (edges[5], edges[6])):
        m = (t >= a) & (t < b)
        w = 180.0 / (b - a)
        gyro_thigh[m, 0] = w * (1 - np.cos(2 * np.pi * (t[m] - a) / (b - a)))  # integrates to 180
    # sit-to-stand and sit-down produce pitch rate
    d_ang = np.gradient(np.degrees(ang), t)
    gyro_thigh[:, 1] += d_ang
    # rotate into an arbitrary phone frame
    from scipy.spatial.transform import Rotation as R

    rot = R.from_rotvec(np.array(phone_rotation))
    acc = rot.apply(acc_thigh) + rng.normal(0, noise, (len(t), 3))
    gyr = rot.apply(gyro_thigh) + rng.normal(0, 2.0, (len(t), 3))
    return [{"t": float(t[i]), "ax": float(acc[i, 0]), "ay": float(acc[i, 1]), "az": float(acc[i, 2]),
             "gx": float(gyr[i, 0]), "gy": float(gyr[i, 1]), "gz": float(gyr[i, 2])} for i in range(len(t))]
