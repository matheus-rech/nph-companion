from __future__ import annotations

import os
from pathlib import Path

DATA_DIR = Path(os.environ.get("NPH_DATA_DIR", Path(__file__).resolve().parent.parent / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)

WEIGHTS_DIR = Path(os.environ.get("NPH_WEIGHTS_DIR", Path(__file__).resolve().parent / "ml" / "weights"))
UNET_WEIGHTS = WEIGHTS_DIR / "unet_ventricles.pt"
CLASSIFIER_WEIGHTS = WEIGHTS_DIR / "nph_classifier.joblib"

DB_PATH = DATA_DIR / "nph.sqlite"
UPLOAD_DIR = DATA_DIR / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

CORS_ORIGINS = [o.strip() for o in os.environ.get("NPH_CORS_ORIGINS", "*").split(",")]
# The Capacitor shell loads the bundled web app from capacitor://localhost (Android/legacy) or
# https://localhost (iOS with iosScheme=https); allow those origins by default so the native app can
# reach the API even when NPH_CORS_ORIGINS pins the PWA origin. Override with NPH_CORS_ORIGIN_REGEX.
CORS_ORIGIN_REGEX = os.environ.get("NPH_CORS_ORIGIN_REGEX", r"^(capacitor|ionic|https?)://localhost(:\d+)?$")

# Gateway de modelos (litellm) para extracao de relatorios brain4care em PDF.
# O container fica na rede bridge (gw 10.200.0.1); a ponte socat e declarada
# em /root/fleet-guards/bridges.desejadas.conf (bridge|8103|nph).
LITELLM_URL = os.environ.get("NPH_LITELLM_URL", "http://10.200.0.1:8103").rstrip("/")
LITELLM_KEY = os.environ.get("NPH_LITELLM_KEY", "")
LITELLM_MODEL = os.environ.get("NPH_LITELLM_MODEL", "airouter/Qwen3.8")

# Optional shared password for review / demo deployments (HTTP Basic auth on every route except
# /api/health). Empty (the default, and production, which sits behind Cloudflare Access) = disabled.
REVIEW_PASSWORD = os.environ.get("NPH_REVIEW_PASSWORD", "")
REVIEW_USER = os.environ.get("NPH_REVIEW_USER", "reviewer")
