"""Compact 2D U-Net for brain / ventricle segmentation (PyTorch, optional).

Classes: 0 background, 1 brain (intracranial, non ventricular), 2 ventricles.
Train with ``python -m nph_backend.ml.train_segmentation`` (see that file for
the expected dataset layout). Weights go to ``ml/weights/unet_ventricles.pt``.
"""
from __future__ import annotations

import numpy as np

try:
    import torch
    import torch.nn as nn
    import torch.nn.functional as F
except Exception as exc:  # pragma: no cover
    raise ImportError("PyTorch is required for the U-Net engine: pip install torch") from exc

INPUT_SIZE = 256


class DoubleConv(nn.Module):
    def __init__(self, cin: int, cout: int):
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv2d(cin, cout, 3, padding=1), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
            nn.Conv2d(cout, cout, 3, padding=1), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
        )

    def forward(self, x):
        return self.net(x)


class UNet(nn.Module):
    def __init__(self, in_channels: int = 1, n_classes: int = 3, base: int = 16):
        super().__init__()
        chs = [base, base * 2, base * 4, base * 8]
        self.enc1 = DoubleConv(in_channels, chs[0])
        self.enc2 = DoubleConv(chs[0], chs[1])
        self.enc3 = DoubleConv(chs[1], chs[2])
        self.bottom = DoubleConv(chs[2], chs[3])
        self.up3 = nn.ConvTranspose2d(chs[3], chs[2], 2, stride=2)
        self.dec3 = DoubleConv(chs[3], chs[2])
        self.up2 = nn.ConvTranspose2d(chs[2], chs[1], 2, stride=2)
        self.dec2 = DoubleConv(chs[2], chs[1])
        self.up1 = nn.ConvTranspose2d(chs[1], chs[0], 2, stride=2)
        self.dec1 = DoubleConv(chs[1], chs[0])
        self.head = nn.Conv2d(chs[0], n_classes, 1)

    def forward(self, x):
        e1 = self.enc1(x)
        e2 = self.enc2(F.max_pool2d(e1, 2))
        e3 = self.enc3(F.max_pool2d(e2, 2))
        b = self.bottom(F.max_pool2d(e3, 2))
        d3 = self.dec3(torch.cat([self.up3(b), e3], 1))
        d2 = self.dec2(torch.cat([self.up2(d3), e2], 1))
        d1 = self.dec1(torch.cat([self.up1(d2), e1], 1))
        return self.head(d1)


def normalise(pixels: np.ndarray) -> np.ndarray:
    p = pixels.astype(np.float32)
    lo, hi = np.percentile(p, 1), np.percentile(p, 99)
    return np.clip((p - lo) / max(hi - lo, 1e-6), 0, 1)


def preprocess(pixels: np.ndarray) -> tuple["torch.Tensor", dict]:
    p = normalise(pixels)
    t = torch.from_numpy(p)[None, None]
    t = F.interpolate(t, size=(INPUT_SIZE, INPUT_SIZE), mode="bilinear", align_corners=False)
    return t, {"shape": pixels.shape}


def postprocess(logits: "torch.Tensor", meta: dict) -> np.ndarray:
    h, w = meta["shape"]
    up = F.interpolate(logits, size=(h, w), mode="bilinear", align_corners=False)
    return up.argmax(1)[0].cpu().numpy().astype(np.uint8)
