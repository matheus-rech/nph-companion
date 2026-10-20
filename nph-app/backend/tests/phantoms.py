"""Synthetic head phantoms for imaging tests (CT Hounsfield units)."""
from __future__ import annotations

import numpy as np


def axial_ct_phantom(size: int = 320, evans: float = 0.34, seed: int = 0) -> np.ndarray:
    """Axial CT-like slice: skull ring, brain, two frontal horn ventricles, some sulcal CSF."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:size, 0:size]
    cy, cx = size / 2, size / 2
    ry, rx = size * 0.42, size * 0.36  # inner skull radii
    img = np.full((size, size), -1000.0)  # air
    outer = ((yy - cy) / (ry + 10)) ** 2 + ((xx - cx) / (rx + 10)) ** 2 <= 1
    inner = ((yy - cy) / ry) ** 2 + ((xx - cx) / rx) ** 2 <= 1
    img[outer] = 900.0  # bone
    img[inner] = 35.0  # parenchyma
    # ventricles: frontal horns as two tilted ellipses in the anterior half; width set by Evans index
    inner_width = 2 * rx
    horn_total = evans * inner_width
    half = horn_total / 2
    for sgn in (-1, 1):
        vcx = cx + sgn * half * 0.55
        vcy = cy - size * 0.05
        vent = ((yy - vcy) / (size * 0.10)) ** 2 + ((xx - vcx) / (half * 0.45)) ** 2 <= 1
        img[vent] = 5.0
        # occipital horns, posterior
        occ = ((yy - (cy + size * 0.12)) / (size * 0.07)) ** 2 + ((xx - (cx + sgn * size * 0.06)) / (size * 0.03)) ** 2 <= 1
        img[occ] = 5.0
    # some peripheral sulcal CSF
    for _ in range(12):
        ang = rng.uniform(0, 2 * np.pi)
        sy, sx = cy + 0.9 * ry * np.sin(ang), cx + 0.9 * rx * np.cos(ang)
        sul = (yy - sy) ** 2 + (xx - sx) ** 2 <= (size * 0.012) ** 2
        img[sul & inner] = 5.0
    img += rng.normal(0, 3.0, img.shape)
    return img.astype(np.float32)


def coronal_ct_phantom(size: int = 320, callosal_angle: float = 70.0, desh: bool = True, seed: int = 0) -> np.ndarray:
    """Coronal CT-like slice with lateral ventricles whose roofs meet at the given callosal angle."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:size, 0:size]
    cy, cx = size / 2, size / 2
    ry, rx = size * 0.42, size * 0.36
    img = np.full((size, size), -1000.0)
    outer = ((yy - cy) / (ry + 10)) ** 2 + ((xx - cx) / (rx + 10)) ** 2 <= 1
    inner = ((yy - cy) / ry) ** 2 + ((xx - cx) / rx) ** 2 <= 1
    img[outer] = 900.0
    img[inner] = 35.0
    # ventricles: two triangles whose upper edges are the roofs meeting at the midline at apex (cx, apex_y)
    apex_y = cy - size * 0.08
    half_ang = np.radians(callosal_angle / 2)
    depth = size * 0.16
    for sgn in (-1, 1):
        dx = sgn * (xx - cx)
        roof = (yy - apex_y) >= dx / np.tan(half_ang)  # below the roof line
        floor = yy <= apex_y + depth
        lateral = (dx >= 0) & (dx <= depth * np.tan(half_ang) * 0.95)
        vent = roof & floor & lateral
        img[vent] = 5.0
    if desh:
        # enlarged Sylvian fissures laterally, tight convexity above
        for sgn in (-1, 1):
            sy, sx = cy + size * 0.02, cx + sgn * rx * 0.82
            syl = ((yy - sy) / (size * 0.09)) ** 2 + ((xx - sx) / (size * 0.035)) ** 2 <= 1
            img[syl & inner] = 5.0
    else:
        # generous convexity sulci
        for k in range(8):
            sx = cx + (k - 3.5) * size * 0.07
            sy = cy - ry * 0.9
            sul = ((yy - sy) / (size * 0.03)) ** 2 + ((xx - sx) / (size * 0.012)) ** 2 <= 1
            img[sul & inner] = 5.0
    img += rng.normal(0, 3.0, img.shape)
    return img.astype(np.float32)
