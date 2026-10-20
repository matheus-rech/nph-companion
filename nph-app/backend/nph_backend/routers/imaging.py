from __future__ import annotations

import json

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlmodel import Session

from ..db import get_session
from ..services.classifier import assess, rule_based_assessment
from ..services.dicom_io import load_image, to_display_uint8
from ..services.features import compute_features
from ..services.overlay import render_overlay
from ..services.segmentation import segment
from .patients import store_record

router = APIRouter(prefix="/api/imaging", tags=["imaging"])

MAX_SIDE = 768


def _downsample(pixels, max_side: int = MAX_SIDE):
    import numpy as np
    from skimage.transform import resize

    h, w = pixels.shape
    scale = max(h, w) / max_side
    if scale <= 1:
        return pixels, 1.0
    out = resize(pixels, (int(h / scale), int(w / scale)), order=1, preserve_range=True, anti_aliasing=True)
    return out.astype(np.float32), scale


@router.post("/assess")
async def assess_image(
    file: UploadFile = File(...),
    plane: str = Form("auto"),  # auto | axial | coronal
    sequence: str = Form("auto"),  # auto | ct | t1 | t2 | flair
    engine: str = Form("auto"),  # auto | classical | unet
    anterior_up: bool = Form(True),
    frame: int | None = Form(None),
    temporal_horn_mm: float | None = Form(None),
    age: int | None = Form(None),
    patient_code: str | None = Form(None),
    phase: str = Form("screening"),
    store: bool = Form(False),
    session: Session = Depends(get_session),
):
    data = await file.read()
    if not data:
        raise HTTPException(400, "empty file")
    try:
        img = load_image(data, file.filename or "", frame=frame)
    except Exception as exc:  # pragma: no cover - depends on codecs available
        raise HTTPException(415, f"Could not decode image: {exc}. Compressed DICOM needs pylibjpeg installed.")
    seq = img.sequence_hint if sequence == "auto" else sequence
    pl = img.orientation if plane == "auto" else plane
    if pl == "sagittal":
        raise HTTPException(400, "Sagittal slices are not supported; use an axial (Evans index) or coronal (callosal angle) slice.")
    pixels, scale = _downsample(img.pixels)
    spacing = None
    if img.pixel_spacing_mm:
        spacing = (img.pixel_spacing_mm[0] * scale, img.pixel_spacing_mm[1] * scale)
    seg = segment(pixels, seq, engine=engine)
    feats = compute_features(seg, pl, spacing, anterior_up=anterior_up)
    fdict = feats.to_dict()
    fdict["temporal_horn_mm"] = temporal_horn_mm
    fdict["age"] = age
    assessment = assess(fdict)
    overlay = render_overlay(pixels, seg, feats, seq)
    result = {
        "image": {
            "is_dicom": img.is_dicom,
            "modality": img.modality,
            "sequence": seq,
            "plane": pl,
            "pixel_spacing_mm": img.pixel_spacing_mm,
            "frames": img.frames,
            "header": img.header,
            "analysis_scale": scale,
            "analysis_shape": list(pixels.shape),
        },
        "segmentation_engine": seg.engine,
        "features": fdict,
        "assessment": assessment.to_dict(),
        "overlay_png": overlay,
    }
    if store and patient_code:
        result["record_id"] = store_record(session, patient_code, "imaging", phase,
                                           {k: v for k, v in result.items() if k != "overlay_png"})
    return result


@router.post("/assess-features")
def assess_features(features: dict):
    """Score manually measured features (Evans index, callosal angle, ...)."""
    return {"assessment": assess(features).to_dict(), "rule_based": rule_based_assessment(features).to_dict()}


@router.post("/preview")
async def preview(file: UploadFile = File(...), frame: int | None = Form(None), window_center: float | None = Form(None),
                  window_width: float | None = Form(None)):
    """Return a windowed PNG of a DICOM (or raster) for display on devices without a DICOM decoder."""
    import base64
    import io

    from PIL import Image

    data = await file.read()
    try:
        img = load_image(data, file.filename or "", frame=frame)
    except Exception as exc:  # pragma: no cover
        raise HTTPException(415, f"Could not decode image: {exc}")
    window = (window_center, window_width) if window_center is not None and window_width is not None else None
    if window is None and img.header.get("WindowCenter") is not None and img.header.get("WindowWidth"):
        window = (img.header["WindowCenter"], img.header["WindowWidth"])
    arr = to_display_uint8(img.pixels, img.sequence_hint, window)
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, format="PNG")
    return {"png": "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode(), "header": img.header,
            "pixel_spacing_mm": img.pixel_spacing_mm, "sequence": img.sequence_hint, "plane": img.orientation,
            "frames": img.frames}
