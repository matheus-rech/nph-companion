"""Load DICOM or ordinary raster images into a normalised 2D float array.

Returns an ``ImageData`` object holding the pixel array (float32, row-major,
anterior side of the head expected at the top of the image), the physical
pixel spacing when it is known, a modality guess and DICOM header fields
useful for the report.
"""
from __future__ import annotations

import io
from dataclasses import dataclass, field
from typing import Any

import numpy as np

try:  # pydicom is a hard dependency but we keep the import defensive for tests
    import pydicom
    from pydicom.pixel_data_handlers.util import apply_modality_lut, apply_voi_lut
except Exception:  # pragma: no cover
    pydicom = None  # type: ignore

from PIL import Image, ImageOps


@dataclass
class ImageData:
    pixels: np.ndarray  # 2D float32
    pixel_spacing_mm: tuple[float, float] | None  # (row spacing, column spacing)
    modality: str  # "CT", "MR", "OT", "PHOTO"
    sequence_hint: str  # "t1", "t2", "flair", "ct", "unknown"
    is_dicom: bool
    orientation: str  # "axial", "coronal", "sagittal", "unknown"
    header: dict[str, Any] = field(default_factory=dict)
    frames: int = 1

    @property
    def shape(self) -> tuple[int, int]:
        return self.pixels.shape  # type: ignore[return-value]


def _guess_sequence(ds: Any) -> str:
    modality = str(getattr(ds, "Modality", "") or "").upper()
    if modality == "CT":
        return "ct"
    desc = " ".join(
        str(getattr(ds, k, "") or "")
        for k in ("SeriesDescription", "ProtocolName", "SequenceName", "ImageType")
    ).lower()
    if "flair" in desc:
        return "flair"
    if "t2" in desc:
        return "t2"
    if "t1" in desc or "mprage" in desc or "spgr" in desc:
        return "t1"
    # Fall back on echo time heuristics for MR
    try:
        te = float(getattr(ds, "EchoTime", 0) or 0)
        ti = float(getattr(ds, "InversionTime", 0) or 0)
        if ti > 1500 and te > 60:
            return "flair"
        if te > 60:
            return "t2"
        if 0 < te < 30:
            return "t1"
    except Exception:
        pass
    return "unknown"


def _guess_orientation(ds: Any) -> str:
    iop = getattr(ds, "ImageOrientationPatient", None)
    if iop is None or len(iop) != 6:
        return "unknown"
    row = np.array(iop[:3], dtype=float)
    col = np.array(iop[3:], dtype=float)
    normal = np.cross(row, col)
    axis = int(np.argmax(np.abs(normal)))
    return {0: "sagittal", 1: "coronal", 2: "axial"}[axis]


def load_image(data: bytes, filename: str = "", frame: int | None = None) -> ImageData:
    """Load a DICOM Part 10 file or a PNG/JPEG/TIFF image."""
    if pydicom is not None and _looks_like_dicom(data, filename):
        return _load_dicom(data, frame)
    return _load_raster(data)


def _looks_like_dicom(data: bytes, filename: str) -> bool:
    if len(data) > 132 and data[128:132] == b"DICM":
        return True
    return filename.lower().endswith((".dcm", ".dicom", ".ima"))


def _load_dicom(data: bytes, frame: int | None) -> ImageData:
    ds = pydicom.dcmread(io.BytesIO(data), force=True)
    arr = ds.pixel_array  # may raise if a compressed transfer syntax lacks a decoder
    frames = 1
    if arr.ndim == 3:
        # Multi-frame or RGB
        if arr.shape[-1] in (3, 4) and getattr(ds, "SamplesPerPixel", 1) > 1:
            arr = arr[..., :3].mean(axis=-1)
        else:
            frames = arr.shape[0]
            idx = frames // 2 if frame is None else max(0, min(frames - 1, frame))
            arr = arr[idx]
    elif arr.ndim == 4:
        frames = arr.shape[0]
        idx = frames // 2 if frame is None else max(0, min(frames - 1, frame))
        arr = arr[idx][..., :3].mean(axis=-1)
    arr = arr.astype(np.float32)
    try:
        arr = apply_modality_lut(arr, ds).astype(np.float32)
    except Exception:
        slope = float(getattr(ds, "RescaleSlope", 1) or 1)
        intercept = float(getattr(ds, "RescaleIntercept", 0) or 0)
        arr = arr * slope + intercept
    if str(getattr(ds, "PhotometricInterpretation", "")).upper() == "MONOCHROME1":
        arr = arr.max() - arr
    spacing = None
    ps = getattr(ds, "PixelSpacing", None) or getattr(ds, "ImagerPixelSpacing", None)
    if ps is not None and len(ps) == 2:
        try:
            spacing = (float(ps[0]), float(ps[1]))
        except Exception:
            spacing = None
    modality = str(getattr(ds, "Modality", "OT") or "OT").upper()
    header = {
        "PatientID": str(getattr(ds, "PatientID", "") or ""),
        "PatientSex": str(getattr(ds, "PatientSex", "") or ""),
        "PatientAge": str(getattr(ds, "PatientAge", "") or ""),
        "StudyDate": str(getattr(ds, "StudyDate", "") or ""),
        "Modality": modality,
        "SeriesDescription": str(getattr(ds, "SeriesDescription", "") or ""),
        "SliceThickness": str(getattr(ds, "SliceThickness", "") or ""),
        "Manufacturer": str(getattr(ds, "Manufacturer", "") or ""),
        "Rows": int(getattr(ds, "Rows", arr.shape[0])),
        "Columns": int(getattr(ds, "Columns", arr.shape[1])),
        "WindowCenter": _first_float(getattr(ds, "WindowCenter", None)),
        "WindowWidth": _first_float(getattr(ds, "WindowWidth", None)),
    }
    return ImageData(
        pixels=arr,
        pixel_spacing_mm=spacing,
        modality=modality,
        sequence_hint=_guess_sequence(ds),
        is_dicom=True,
        orientation=_guess_orientation(ds),
        header=header,
        frames=frames,
    )


def _first_float(v: Any) -> float | None:
    if v is None:
        return None
    try:
        if hasattr(v, "__iter__") and not isinstance(v, (str, bytes)):
            return float(list(v)[0])
        return float(v)
    except Exception:
        return None


def _load_raster(data: bytes) -> ImageData:
    img = Image.open(io.BytesIO(data))
    img = ImageOps.exif_transpose(img)
    if img.mode not in ("L", "I;16", "I", "F"):
        img = img.convert("L")
    arr = np.asarray(img).astype(np.float32)
    return ImageData(
        pixels=arr,
        pixel_spacing_mm=None,
        modality="PHOTO",
        sequence_hint="unknown",
        is_dicom=False,
        orientation="unknown",
        header={"Rows": arr.shape[0], "Columns": arr.shape[1]},
    )


def to_display_uint8(pixels: np.ndarray, sequence_hint: str = "unknown",
                     window: tuple[float, float] | None = None) -> np.ndarray:
    """Window an image into 0..255 for display. CT gets a brain window by default."""
    arr = pixels.astype(np.float32)
    if window is not None:
        center, width = window
        lo, hi = center - width / 2, center + width / 2
    elif sequence_hint == "ct":
        lo, hi = 0.0, 80.0  # brain window W80 L40
    else:
        lo, hi = np.percentile(arr, 1), np.percentile(arr, 99.5)
        if hi <= lo:
            lo, hi = float(arr.min()), float(arr.max() or 1.0)
    out = np.clip((arr - lo) / max(hi - lo, 1e-6), 0, 1) * 255
    return out.astype(np.uint8)
