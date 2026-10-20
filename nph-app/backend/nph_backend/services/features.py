"""Radiological NPH features computed from segmentation masks.

Implemented markers (with the usual thresholds from the iNPH literature):

* Evans index (EI): maximal frontal horn width / maximal inner skull width on the
  same axial slice. EI > 0.30 is the classical ventriculomegaly criterion;
  age adjusted cut-offs are higher (Brix et al. 2017 suggest ~0.33-0.36 in the
  elderly). Requires an axial slice through the frontal horns.
* Ventricle to brain area ratio (VBR): ventricular CSF area / intracranial area on
  the slice. Slice level 2D proxy of the volumetric ventricle/brain ratio used by
  the UCSB NPH_Prediction pipeline.
* Callosal angle (CA): angle between the lateral ventricle roofs on a coronal slice
  through the posterior commissure. CA < 90 deg supports iNPH; <= 71 deg reached
  95% specificity in the Radscale work (Kockum et al.).
* DESH proxies on a coronal slice: Sylvian fissure CSF fraction (lateral peripheral
  CSF) versus high convexity CSF fraction (superior peripheral CSF). A high
  Sylvian/convexity ratio indicates the disproportion that defines DESH.
* Peripheral CSF fraction overall (subarachnoid area / brain area).

Everything is a 2D approximation of the 3D scoring systems (iNPH Radscale,
DESH score) and is meant to support, not replace, a radiologist.
"""
from __future__ import annotations

from dataclasses import dataclass, field, asdict
from typing import Any

import numpy as np

from .jsonable import to_native
from scipy import ndimage as ndi
from skimage import measure, morphology

from .segmentation import SegmentationResult


@dataclass
class LineSegment:
    x1: float
    y1: float
    x2: float
    y2: float
    label: str


@dataclass
class ImagingFeatures:
    evans_index: float | None = None
    frontal_horn_width_px: float | None = None
    inner_skull_width_px: float | None = None
    frontal_horn_width_mm: float | None = None
    inner_skull_width_mm: float | None = None
    ventricle_brain_ratio: float | None = None
    ventricle_area_px: int = 0
    brain_area_px: int = 0
    subarachnoid_fraction: float | None = None
    callosal_angle_deg: float | None = None
    sylvian_csf_fraction: float | None = None
    convexity_csf_fraction: float | None = None
    desh_ratio: float | None = None
    slice_plane: str = "axial"
    overlays: list[LineSegment] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["overlays"] = [asdict(o) for o in self.overlays]
        return to_native(d)


def _horizontal_extent(mask: np.ndarray) -> tuple[float, int, int, int] | None:
    """Widest horizontal row extent: (width, row, x_left, x_right)."""
    if mask.sum() == 0:
        return None
    best = None
    rows = np.nonzero(mask.any(axis=1))[0]
    for r in rows:
        xs = np.nonzero(mask[r])[0]
        w = xs.max() - xs.min() + 1
        if best is None or w > best[0]:
            best = (float(w), int(r), int(xs.min()), int(xs.max()))
    return best


def evans_index(seg: SegmentationResult, anterior_up: bool = True) -> tuple[dict[str, Any], list[LineSegment], list[str]]:
    notes: list[str] = []
    overlays: list[LineSegment] = []
    out: dict[str, Any] = {}
    brain_ext = _horizontal_extent(seg.brain)
    if brain_ext is None:
        return out, overlays, ["Brain mask missing; Evans index not computed."]
    bw, brow, bx1, bx2 = brain_ext
    out["inner_skull_width_px"] = bw
    overlays.append(LineSegment(bx1, brow, bx2, brow, "inner skull width"))
    vent = seg.ventricles
    if vent.sum() == 0:
        return out, overlays, ["Ventricles not found; Evans index not computed."]
    ys = np.nonzero(vent.any(axis=1))[0]
    y0, y1 = ys.min(), ys.max()
    # Frontal horns are the anterior part of the ventricular system: anterior third.
    n = y1 - y0 + 1
    if anterior_up:
        region = vent.copy()
        region[y0 + max(1, int(n * 0.45)):, :] = False
    else:
        region = vent.copy()
        region[: y1 - max(1, int(n * 0.45)), :] = False
    ext = _horizontal_extent(region)
    if ext is None:
        ext = _horizontal_extent(vent)
        notes.append("Anterior ventricle region empty; used full ventricle width.")
    fw, frow, fx1, fx2 = ext  # type: ignore[misc]
    out["frontal_horn_width_px"] = fw
    overlays.append(LineSegment(fx1, frow, fx2, frow, "frontal horn width"))
    out["evans_index"] = round(fw / bw, 3) if bw > 0 else None
    return out, overlays, notes


def callosal_angle(seg: SegmentationResult) -> tuple[float | None, list[LineSegment], list[str]]:
    """Angle between the roofs of the lateral ventricles on a coronal slice.

    The ventricle mask is split at the midline; for each side the superior boundary
    of the ventricle in its medial two thirds is fitted with a straight line. The
    callosal angle is the angle between the two lines measured below their
    intersection (i.e. opening downwards, as in the radiological definition).
    """
    vent = seg.ventricles
    notes: list[str] = []
    if vent.sum() < 30:
        return None, [], ["Ventricles too small for callosal angle."]
    ys, xs = np.nonzero(vent)
    mid = (xs.min() + xs.max()) / 2.0
    lines = []
    overlays: list[LineSegment] = []
    for side, sel in (("left", xs < mid), ("right", xs >= mid)):
        sx, sy = xs[sel], ys[sel]
        if sx.size < 15:
            notes.append(f"{side} ventricle not found for callosal angle.")
            return None, [], notes
        # superior boundary: minimal row per column
        cols = np.unique(sx)
        top = np.array([sy[sx == c].min() for c in cols], dtype=float)
        cols = cols.astype(float)
        # keep medial 2/3 of columns
        if side == "left":
            keep = cols >= cols.min() + (cols.max() - cols.min()) / 3.0
        else:
            keep = cols <= cols.max() - (cols.max() - cols.min()) / 3.0
        if keep.sum() >= 5:
            cols, top = cols[keep], top[keep]
        if cols.size < 3:
            notes.append(f"Too few boundary points on the {side} ventricle roof.")
            return None, [], notes
        a, b = np.polyfit(cols, top, 1)  # y = a x + b
        lines.append((a, b))
        x_a, x_b = cols.min(), cols.max()
        overlays.append(LineSegment(x_a, a * x_a + b, x_b, a * x_b + b, f"{side} ventricle roof"))
    (a1, b1), (a2, b2) = lines
    # Direction vectors pointing laterally (away from midline) along each roof.
    v1 = np.array([-1.0, -a1])  # left roof goes to the left
    v2 = np.array([1.0, a2])  # right roof goes to the right
    cosang = np.dot(v1, v2) / (np.linalg.norm(v1) * np.linalg.norm(v2))
    ang = float(np.degrees(np.arccos(np.clip(cosang, -1, 1))))
    # In a coronal slice with the vertex up, roofs sloping towards the midline form the
    # callosal angle below their intersection; the angle between the lateral vectors is it.
    return round(ang, 1), overlays, notes


def desh_proxies(seg: SegmentationResult) -> tuple[dict[str, float | None], list[str]]:
    """Sylvian vs high convexity CSF on a coronal slice.

    Peripheral CSF is divided by position relative to the brain bounding box:
    * convexity band: upper 22% of the brain height, within the medial 70% of width;
    * Sylvian bands: lateral 25% of width, vertical band between 35% and 75% of height.
    Each fraction is CSF area / band area.
    """
    notes: list[str] = []
    brain = seg.brain
    if brain.sum() == 0:
        return {"sylvian_csf_fraction": None, "convexity_csf_fraction": None, "desh_ratio": None}, ["No brain mask."]
    ys, xs = np.nonzero(brain)
    y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max()
    h, w = y1 - y0 + 1, x1 - x0 + 1
    yy, xx = np.mgrid[0:brain.shape[0], 0:brain.shape[1]]
    conv_band = brain & (yy < y0 + 0.22 * h) & (xx > x0 + 0.15 * w) & (xx < x1 - 0.15 * w)
    syl_band = brain & (yy > y0 + 0.35 * h) & (yy < y0 + 0.75 * h) & ((xx < x0 + 0.25 * w) | (xx > x1 - 0.25 * w))
    periph = seg.subarachnoid
    conv = periph[conv_band].mean() if conv_band.sum() else None
    syl = periph[syl_band].mean() if syl_band.sum() else None
    ratio = None
    if conv is not None and syl is not None:
        ratio = round(float(syl) / max(float(conv), 0.005), 2)
    return {
        "sylvian_csf_fraction": None if syl is None else round(float(syl), 3),
        "convexity_csf_fraction": None if conv is None else round(float(conv), 3),
        "desh_ratio": ratio,
    }, notes


def compute_features(seg: SegmentationResult, plane: str, pixel_spacing_mm: tuple[float, float] | None,
                     anterior_up: bool = True) -> ImagingFeatures:
    f = ImagingFeatures(slice_plane=plane)
    f.brain_area_px = int(seg.brain.sum())
    f.ventricle_area_px = int(seg.ventricles.sum())
    if f.brain_area_px:
        f.ventricle_brain_ratio = round(f.ventricle_area_px / f.brain_area_px, 4)
        f.subarachnoid_fraction = round(int(seg.subarachnoid.sum()) / f.brain_area_px, 4)
    f.notes.extend(seg.notes)
    if plane in ("axial", "unknown"):
        ei, ov, notes = evans_index(seg, anterior_up=anterior_up)
        f.overlays.extend(ov)
        f.notes.extend(notes)
        f.evans_index = ei.get("evans_index")
        f.frontal_horn_width_px = ei.get("frontal_horn_width_px")
        f.inner_skull_width_px = ei.get("inner_skull_width_px")
        if pixel_spacing_mm and f.frontal_horn_width_px:
            f.frontal_horn_width_mm = round(f.frontal_horn_width_px * pixel_spacing_mm[1], 1)
        if pixel_spacing_mm and f.inner_skull_width_px:
            f.inner_skull_width_mm = round(f.inner_skull_width_px * pixel_spacing_mm[1], 1)
        if plane == "unknown":
            f.notes.append("Slice plane unknown: Evans index assumes an axial slice through the frontal horns.")
    if plane in ("coronal",):
        ca, ov, notes = callosal_angle(seg)
        f.callosal_angle_deg = ca
        f.overlays.extend(ov)
        f.notes.extend(notes)
        d, notes = desh_proxies(seg)
        f.sylvian_csf_fraction = d["sylvian_csf_fraction"]
        f.convexity_csf_fraction = d["convexity_csf_fraction"]
        f.desh_ratio = d["desh_ratio"]
        f.notes.extend(notes)
    return f
