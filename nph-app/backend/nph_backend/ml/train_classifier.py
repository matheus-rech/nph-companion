"""Train the NPH likelihood classifier on a feature CSV.

CSV columns (missing values allowed, use empty cells):
    evans_index, ventricle_brain_ratio, callosal_angle_deg, desh_ratio,
    subarachnoid_fraction, temporal_horn_mm, age, label
label: 1 = iNPH (shunt responsive or expert consensus), 0 = control / mimic.

Features can be produced in bulk with ``python -m nph_backend.ml.extract_features``
style scripts calling ``services.features.compute_features`` on your slices.

Usage:
    python -m nph_backend.ml.train_classifier --csv data/features.csv --out nph_backend/ml/weights/nph_classifier.joblib
"""
from __future__ import annotations

import argparse
import csv
from pathlib import Path

import joblib
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import cross_val_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from ..services.classifier import FEATURE_ORDER


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True)
    ap.add_argument("--model", choices=["logistic", "gbm"], default="logistic")
    ap.add_argument("--out", default="nph_backend/ml/weights/nph_classifier.joblib")
    args = ap.parse_args()
    X, y = [], []
    with open(args.csv, newline="") as fh:
        for row in csv.DictReader(fh):
            X.append([float(row[k]) if row.get(k) not in (None, "") else np.nan for k in FEATURE_ORDER])
            y.append(int(row["label"]))
    X, y = np.array(X), np.array(y)
    if args.model == "logistic":
        model = make_pipeline(SimpleImputer(strategy="median"), StandardScaler(),
                              LogisticRegression(C=1.0, class_weight="balanced", max_iter=1000))
    else:
        model = HistGradientBoostingClassifier(max_depth=3, learning_rate=0.05, max_iter=300)
    scores = cross_val_score(model, X, y, cv=min(5, max(2, int(np.bincount(y).min()))), scoring="roc_auc")
    print(f"cross validated AUC {scores.mean():.3f} +/- {scores.std():.3f} (n={len(y)})")
    model.fit(X, y)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": model, "features": FEATURE_ORDER, "cv_auc": float(scores.mean())}, args.out)
    print(f"saved {args.out}")


if __name__ == "__main__":
    main()
