"""Render segmentation masks and measurement lines onto the image as PNG."""
from __future__ import annotations

import base64
import io

import numpy as np
from PIL import Image, ImageDraw

from .dicom_io import to_display_uint8
from .features import ImagingFeatures
from .segmentation import SegmentationResult


def render_overlay(pixels: np.ndarray, seg: SegmentationResult, feats: ImagingFeatures,
                   sequence_hint: str, window: tuple[float, float] | None = None) -> str:
    base = to_display_uint8(pixels, sequence_hint, window)
    rgb = np.stack([base, base, base], axis=-1).astype(np.float32)
    # Colour blend: ventricles cyan, subarachnoid CSF yellow, brain outline green
    def blend(mask: np.ndarray, colour: tuple[int, int, int], alpha: float) -> None:
        if mask.sum() == 0:
            return
        col = np.array(colour, dtype=np.float32)
        rgb[mask] = rgb[mask] * (1 - alpha) + col * alpha

    blend(seg.subarachnoid, (255, 210, 40), 0.35)
    blend(seg.ventricles, (40, 200, 255), 0.45)
    img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(img)
    # brain outline
    from skimage import measure

    for contour in measure.find_contours(seg.brain.astype(float), 0.5):
        pts = [(float(c[1]), float(c[0])) for c in contour[::4]]
        if len(pts) > 2:
            draw.line(pts + [pts[0]], fill=(80, 255, 120), width=1)
    colours = {"inner skull width": (255, 80, 80), "frontal horn width": (255, 160, 0),
               "left ventricle roof": (255, 0, 255), "right ventricle roof": (255, 0, 255)}
    for ov in feats.overlays:
        draw.line([(ov.x1, ov.y1), (ov.x2, ov.y2)], fill=colours.get(ov.label, (255, 255, 255)), width=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
