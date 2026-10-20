"""Brain, CSF and ventricle segmentation for a single 2D slice.

Two engines are provided:

* ``classical`` - thresholding, clustering and morphology (no training needed).
  It follows the spirit of the volumetric pipelines published for NPH
  (UCSB-VRL/NPH_Prediction morphological Chan-Vese branch; hydroDetector tissue
  maps) but works on one representative slice, which is what a phone user can
  provide as a photo or a single DICOM file.
* ``unet`` - a small 2D U-Net (PyTorch) whose weights can be trained with
  ``nph_backend/ml/train_segmentation.py``. It is used automatically when the
  weights file exists and torch is importable; otherwise the classical engine
  runs.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy import ndimage as ndi
from skimage import filters, measure, morphology, segmentation as sks
from sklearn.cluster import KMeans

from ..config import UNET_WEIGHTS


@dataclass
class SegmentationResult:
    brain: np.ndarray  # bool mask of intracranial tissue + CSF
    csf: np.ndarray  # bool mask of all CSF inside brain mask
    ventricles: np.ndarray  # bool mask of ventricular CSF
    subarachnoid: np.ndarray  # bool mask of peripheral CSF
    engine: str
    notes: list[str]


def _largest_component(mask: np.ndarray) -> np.ndarray:
    lab, n = ndi.label(mask)
    if n == 0:
        return mask
    sizes = ndi.sum(mask, lab, range(1, n + 1))
    return lab == (int(np.argmax(sizes)) + 1)


def brain_mask(pixels: np.ndarray, sequence_hint: str) -> tuple[np.ndarray, list[str]]:
    """Approximate intracranial mask."""
    notes: list[str] = []
    h, w = pixels.shape
    if sequence_hint == "ct":
        # Brain parenchyma + CSF sit between roughly -10 and 100 HU; bone is > 300.
        soft = (pixels > -20) & (pixels < 120)
        bone = pixels > 250
        if bone.sum() < 0.005 * pixels.size:
            notes.append("No skull detected in CT values; image may not be a calibrated CT (treated as generic).")
            return _generic_brain_mask(pixels, notes)
        # Everything inside the skull: fill the bone ring, then remove bone.
        skull_filled = ndi.binary_fill_holes(morphology.closing(bone, morphology.disk(3)))
        inside = skull_filled & ~morphology.dilation(bone, morphology.disk(2))
        mask = inside & soft
        mask = morphology.opening(mask, morphology.disk(3))
        mask = _largest_component(mask)
        mask = ndi.binary_fill_holes(mask)
        if mask.sum() < 0.03 * pixels.size:
            notes.append("Skull based CT mask was too small; used generic mask instead.")
            return _generic_brain_mask(pixels, notes)
        return mask, notes
    return _generic_brain_mask(pixels, notes)


def _generic_brain_mask(pixels: np.ndarray, notes: list[str]) -> tuple[np.ndarray, list[str]]:
    """Head foreground -> erode scalp/skull -> keep largest blob (works for MR and photos)."""
    p = pixels.astype(np.float32)
    lo, hi = np.percentile(p, 0.5), np.percentile(p, 99.5)
    p = np.clip((p - lo) / max(hi - lo, 1e-6), 0, 1)
    smooth = filters.gaussian(p, sigma=1.5)
    t = filters.threshold_otsu(smooth)
    fg = smooth > t * 0.6
    fg = ndi.binary_fill_holes(morphology.closing(fg, morphology.disk(5)))
    fg = _largest_component(fg)
    # Estimate the head radius and erode by ~8% to drop scalp and skull.
    area = fg.sum()
    if area == 0:
        notes.append("Could not find a head in the image.")
        return fg, notes
    radius = np.sqrt(area / np.pi)
    erode_r = max(3, int(radius * 0.08))
    inner = morphology.erosion(fg, morphology.disk(erode_r))
    # Inside the head the skull is bright on CT-like photos and dark on MR; a second
    # Otsu split inside the eroded region separates bright bone from tissue on MR images
    # where the skull marrow ring is still present.
    inner = _largest_component(inner)
    inner = ndi.binary_fill_holes(inner)
    return inner, notes


def csf_mask(pixels: np.ndarray, brain: np.ndarray, sequence_hint: str) -> tuple[np.ndarray, list[str]]:
    """Segment CSF inside the brain mask.

    CSF is dark on CT, T1 and FLAIR and bright on T2. When the sequence is unknown we
    assume the dark convention (CT/T1/FLAIR) and say so in the notes; the API lets the
    user override the sequence.
    """
    notes: list[str] = []
    vals = pixels[brain]
    if vals.size < 100:
        return np.zeros_like(brain), ["Brain mask empty; CSF not segmented."]
    if sequence_hint == "ct":
        csf = brain & (pixels < 18) & (pixels > -30)
        csf = morphology.opening(csf, morphology.disk(1))
        return csf, notes
    bright_csf = sequence_hint == "t2"
    if sequence_hint == "unknown":
        notes.append("Sequence unknown: CSF assumed dark (CT/T1/FLAIR convention). Choose T2 if CSF is bright.")
    # 3-class k-means on smoothed intensities inside the brain: CSF / GM / WM
    sm = filters.gaussian(pixels.astype(np.float32), sigma=1.0)
    sample = sm[brain].reshape(-1, 1)
    if sample.shape[0] > 60000:
        rng = np.random.default_rng(0)
        sample = sample[rng.choice(sample.shape[0], 60000, replace=False)]
    km = KMeans(n_clusters=3, n_init=4, random_state=0).fit(sample)
    centers = km.cluster_centers_.ravel()
    order = np.argsort(centers)
    csf_cluster = order[-1] if bright_csf else order[0]
    labels = np.full(pixels.shape, -1, dtype=int)
    labels[brain] = km.predict(sm[brain].reshape(-1, 1))
    csf = labels == csf_cluster
    csf = morphology.opening(csf, morphology.disk(1))
    return csf, notes


def split_ventricles(csf: np.ndarray, brain: np.ndarray) -> tuple[np.ndarray, np.ndarray, list[str]]:
    """Separate ventricular CSF (central, not touching the brain border) from subarachnoid CSF."""
    notes: list[str] = []
    if csf.sum() == 0:
        return np.zeros_like(csf), np.zeros_like(csf), ["No CSF found."]
    border = brain & ~morphology.erosion(brain, morphology.disk(4))
    lab, n = ndi.label(csf)
    ventricles = np.zeros_like(csf)
    subarachnoid = np.zeros_like(csf)
    ys, xs = np.nonzero(brain)
    cy, cx = ys.mean(), xs.mean()
    bh, bw = ys.max() - ys.min() + 1, xs.max() - xs.min() + 1
    brain_area = brain.sum()
    for i in range(1, n + 1):
        comp = lab == i
        area = comp.sum()
        if area < max(8, 0.0004 * brain_area):
            continue
        touches_border = (comp & border).sum() > 0.05 * area
        cys, cxs = np.nonzero(comp)
        dy = abs(cys.mean() - cy) / bh
        dx = abs(cxs.mean() - cx) / bw
        central = dx < 0.28 and dy < 0.32
        if central and not touches_border:
            ventricles |= comp
        else:
            subarachnoid |= comp
    if ventricles.sum() == 0:
        # Relax: take the most central large components even if they touch the border
        # (happens with heavy ventriculomegaly on thin-brain-mantle slices).
        cands = []
        for i in range(1, n + 1):
            comp = lab == i
            area = comp.sum()
            if area < 0.002 * brain_area:
                continue
            cys, cxs = np.nonzero(comp)
            d = np.hypot((cys.mean() - cy) / bh, (cxs.mean() - cx) / bw)
            cands.append((d, i))
        cands.sort()
        for d, i in cands[:2]:
            if d < 0.3:
                ventricles |= lab == i
                subarachnoid &= ~(lab == i)
        if ventricles.sum():
            notes.append("Ventricles touch the brain mask border; measurements may be less reliable.")
        else:
            notes.append("No central CSF component identified as ventricles.")
    ventricles = ndi.binary_fill_holes(morphology.closing(ventricles, morphology.disk(2)))
    return ventricles, subarachnoid, notes


def segment_classical(pixels: np.ndarray, sequence_hint: str) -> SegmentationResult:
    brain, n1 = brain_mask(pixels, sequence_hint)
    csf, n2 = csf_mask(pixels, brain, sequence_hint)
    vent, sub, n3 = split_ventricles(csf, brain)
    return SegmentationResult(brain=brain, csf=csf, ventricles=vent, subarachnoid=sub,
                              engine="classical", notes=n1 + n2 + n3)


def segment_unet(pixels: np.ndarray, sequence_hint: str) -> SegmentationResult | None:
    """Run the trained U-Net when available; returns None when it is not."""
    if not UNET_WEIGHTS.exists():
        return None
    try:
        import torch  # noqa: WPS433

        from ..ml.unet import UNet, preprocess, postprocess
    except Exception:
        return None
    model = UNet(in_channels=1, n_classes=3)
    state = torch.load(UNET_WEIGHTS, map_location="cpu")
    model.load_state_dict(state["model"] if isinstance(state, dict) and "model" in state else state)
    model.eval()
    with torch.no_grad():
        x, meta = preprocess(pixels)
        logits = model(x)
    labels = postprocess(logits, meta)  # 0 background, 1 brain, 2 ventricles
    brain = labels >= 1
    vent = labels == 2
    csf, _ = csf_mask(pixels, brain, sequence_hint)
    sub = csf & ~vent
    return SegmentationResult(brain=brain, csf=csf | vent, ventricles=vent, subarachnoid=sub,
                              engine="unet", notes=["U-Net weights used for brain/ventricle masks."])


def segment(pixels: np.ndarray, sequence_hint: str, engine: str = "auto") -> SegmentationResult:
    if engine in ("auto", "unet"):
        res = segment_unet(pixels, sequence_hint)
        if res is not None:
            return res
        if engine == "unet":
            res = segment_classical(pixels, sequence_hint)
            res.notes.insert(0, "U-Net weights not available; fell back to classical segmentation.")
            return res
    return segment_classical(pixels, sequence_hint)


__all__ = ["SegmentationResult", "segment", "segment_classical", "segment_unet", "brain_mask", "csf_mask",
           "split_ventricles"]
