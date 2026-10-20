"""Train the ventricle U-Net.

Dataset layout (2D slices):
    data/seg/images/*.png|*.npy   grayscale slice (any intensity range)
    data/seg/masks/<same stem>.png|*.npy   label map: 0 background, 1 brain, 2 ventricles

Slices can be exported from public 3D datasets with a small script:
* CT: CQ500 (ventricles need manual labels) or your institutional cohort;
* MRI: OASIS-3 / ADNI FreeSurfer segmentations (lateral + third ventricle labels
  4, 5, 14, 43, 44 -> class 2; every other brain label -> class 1). The UCSB
  NPH_Prediction repository documents a similar labelling protocol for CT.

Usage:
    python -m nph_backend.ml.train_segmentation --data data/seg --epochs 40 --out nph_backend/ml/weights/unet_ventricles.pt
"""
from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np

from .unet import INPUT_SIZE, UNet, normalise


def _load(path: Path) -> np.ndarray:
    if path.suffix == ".npy":
        return np.load(path)
    from PIL import Image

    return np.asarray(Image.open(path).convert("L" if "mask" not in str(path.parent) else "L"))


def main() -> None:
    import torch
    import torch.nn.functional as F
    from torch.utils.data import DataLoader, Dataset

    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--out", default="nph_backend/ml/weights/unet_ventricles.pt")
    args = ap.parse_args()

    root = Path(args.data)
    images = sorted((root / "images").glob("*"))
    pairs = [(p, root / "masks" / (p.stem + ext)) for p in images for ext in (".png", ".npy") if
             (root / "masks" / (p.stem + ext)).exists()]
    if not pairs:
        raise SystemExit("No image/mask pairs found.")

    class Ds(Dataset):
        def __len__(self):
            return len(pairs)

        def __getitem__(self, i):
            img = normalise(_load(pairs[i][0]).astype(np.float32))
            msk = _load(pairs[i][1]).astype(np.int64)
            x = torch.from_numpy(img)[None, None]
            y = torch.from_numpy(msk)[None, None].float()
            x = F.interpolate(x, size=(INPUT_SIZE, INPUT_SIZE), mode="bilinear", align_corners=False)[0]
            y = F.interpolate(y, size=(INPUT_SIZE, INPUT_SIZE), mode="nearest")[0, 0].long()
            if np.random.rand() < 0.5:  # horizontal flip augmentation
                x, y = x.flip(-1), y.flip(-1)
            return x, y

    n_val = max(1, len(pairs) // 10)
    ds = Ds()
    train_ds, val_ds = torch.utils.data.random_split(ds, [len(ds) - n_val, n_val])
    dl = DataLoader(train_ds, batch_size=args.batch, shuffle=True)
    vl = DataLoader(val_ds, batch_size=args.batch)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = UNet().to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr)
    weights = torch.tensor([0.2, 1.0, 3.0], device=device)  # ventricles are small
    best = 0.0
    for epoch in range(args.epochs):
        model.train()
        for x, y in dl:
            x, y = x.to(device), y.to(device)
            loss = F.cross_entropy(model(x), y, weight=weights)
            opt.zero_grad()
            loss.backward()
            opt.step()
        model.eval()
        dice = []
        with torch.no_grad():
            for x, y in vl:
                pred = model(x.to(device)).argmax(1).cpu()
                inter = ((pred == 2) & (y == 2)).sum().item()
                denom = (pred == 2).sum().item() + (y == 2).sum().item()
                dice.append(2 * inter / denom if denom else 1.0)
        d = float(np.mean(dice))
        print(f"epoch {epoch + 1}/{args.epochs} loss {loss.item():.4f} val ventricle dice {d:.3f}")
        if d >= best:
            best = d
            Path(args.out).parent.mkdir(parents=True, exist_ok=True)
            torch.save({"model": model.state_dict(), "dice": d}, args.out)
    print(f"best ventricle dice {best:.3f} -> {args.out}")


if __name__ == "__main__":
    main()
