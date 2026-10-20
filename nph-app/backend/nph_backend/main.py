from __future__ import annotations

import os
from pathlib import Path

import base64
import secrets

from fastapi import FastAPI
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware

from . import __version__, config
from .config import CORS_ORIGINS, CORS_ORIGIN_REGEX
from .db import init_db
from .routers import cognition, decision, gait, icp, imaging, patients, reports, taptest
from .services import jev

app = FastAPI(title="NPH Companion API", version=__version__,
              description="Gait (TUG), imaging, cognition and brain4care analytics for normal pressure hydrocephalus.")

for r in (patients.router, gait.router, imaging.router, cognition.router, icp.router,
          reports.router, taptest.router, decision.router):
    app.include_router(r)


def _basic_auth_ok(header: str | None) -> bool:
    """Constant-time check of an `Authorization: Basic` header against the review credentials."""
    if not header or not header.startswith("Basic "):
        return False
    try:
        user, _, pwd = base64.b64decode(header[6:]).decode("utf-8").partition(":")
    except Exception:
        return False
    return secrets.compare_digest(user, config.REVIEW_USER) and secrets.compare_digest(pwd, config.REVIEW_PASSWORD)


async def review_password_gate(request, call_next):
    """Opt-in shared-password gate for review/demo deployments (NPH_REVIEW_PASSWORD).

    Disabled when the variable is empty, so production (behind Cloudflare Access) is unaffected.
    /api/health stays open so platform health checks keep working. The PWA, its service worker and
    the API share one origin, so the browser re-sends the credentials automatically.
    """
    if not config.REVIEW_PASSWORD or request.url.path == "/api/health" or request.method == "OPTIONS":
        # OPTIONS = CORS preflight from the native shell / another origin; it never carries credentials.
        return await call_next(request)
    if _basic_auth_ok(request.headers.get("authorization")):
        return await call_next(request)
    return Response("NPH Companion review build: password required", status_code=401,
                    headers={"WWW-Authenticate": 'Basic realm="NPH Companion review", charset="UTF-8"'})


# Middleware order matters: Starlette wraps each add_middleware call around the previous ones, so
# CORS is added LAST to be the OUTERMOST layer. That way preflights are answered by CORS before the
# gate sees them and 401s from the gate still carry CORS headers (the native shell is cross-origin:
# web assets are bundled in the app, the API lives on a server).
app.add_middleware(BaseHTTPMiddleware, dispatch=review_password_gate)
app.add_middleware(CORSMiddleware, allow_origins=CORS_ORIGINS, allow_origin_regex=CORS_ORIGIN_REGEX,
                   allow_credentials=False, allow_methods=["*"], allow_headers=["*"],
                   expose_headers=["WWW-Authenticate"])


@app.on_event("startup")
def _startup() -> None:
    init_db()


@app.get("/api/health")
def health():
    from .config import CLASSIFIER_WEIGHTS, UNET_WEIGHTS

    return {"status": "ok", "version": __version__, "unet_weights": UNET_WEIGHTS.exists(),
            "classifier_weights": CLASSIFIER_WEIGHTS.exists(),
            # deployment parity info (never the key itself)
            "llm": {"url": config.LITELLM_URL, "model": config.LITELLM_MODEL, "key_configured": bool(config.LITELLM_KEY)},
            "review_gate": bool(config.REVIEW_PASSWORD)}


# Serve the built PWA (frontend/dist) from the same origin when it exists, so a single
# HTTPS host provides the app, the service worker and the API.
_dist = Path(os.environ.get("NPH_FRONTEND_DIST", Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"))
if _dist.exists():
    app.mount("/", StaticFiles(directory=str(_dist), html=True), name="pwa")
