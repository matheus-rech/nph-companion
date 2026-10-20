"""Tap test (CSF removal) report storage.

The PWA keeps the tap test checklist record in IndexedDB; this router only holds
the hospital PDF report so it survives a browser wipe and can be shared. Uploads
are stored under the data volume, one sub-directory per patient, and served back
by the same relative URL the PWA stores next to the record.

Nothing here is medical logic: the file is stored byte-for-byte and only a
download link comes back. The clinical judgment (responder / non-responder)
lives in the tap test record and is read by the Decision endpoint.
"""
from __future__ import annotations

import os
import re
import time
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse

router = APIRouter(prefix="/api/taptest", tags=["taptest"])

_DATA_DIR = Path(os.environ.get("NPH_DATA_DIR", "/data"))
_REPORT_ROOT = _DATA_DIR / "taptest"
_MAX_BYTES = 15 * 1024 * 1024   # 15 MB
# Patient codes and file names are written straight into the filesystem path,
# so keep only the boring subset and collapse everything else to "_".
_SAFE = re.compile(r"[^A-Za-z0-9._-]")
# Strip leading dots so a name like ".." cannot escape the per-patient directory.
_LEADING_DOTS = re.compile(r"^\.+")


def _safe_part(part: str) -> str:
    part = _SAFE.sub("_", part).strip()
    part = _LEADING_DOTS.sub("", part)
    return part or "unknown"


def _report_dir(code: str) -> Path:
    return _REPORT_ROOT / _safe_part(code)


def _unique_path(directory: Path, name: str) -> Path:
    """Avoid clobbering an earlier report with the same file name."""
    candidate = directory / name
    if not candidate.exists():
        return candidate
    stem, dot, ext = name.partition(".")
    stamp = time.strftime("%Y%m%d-%H%M%S")
    for i in range(1, 1000):
        suffix = f"{stamp}-{i}" if i > 1 else stamp
        candidate = directory / (f"{stem}.{suffix}.{ext}" if dot else f"{stem}.{suffix}")
        if not candidate.exists():
            return candidate
    raise HTTPException(409, "too many reports with this name")


@router.post("/report")
async def upload_report(file: UploadFile = File(...), patient_code: str = Form(...)):
    code = _safe_part(patient_code)
    if code == "unknown":
        raise HTTPException(400, "patient_code is required")
    data = await file.read()
    if not data:
        raise HTTPException(400, "empty file")
    if data[:4] != b"%PDF":
        raise HTTPException(415, "not a PDF (expected %PDF header)")
    if len(data) > _MAX_BYTES:
        raise HTTPException(413, "PDF too large (max 15 MB)")

    name = _safe_part(file.filename or f"report-{int(time.time())}.pdf")
    if not name.lower().endswith(".pdf"):
        name += ".pdf"
    directory = _report_dir(code)
    directory.mkdir(parents=True, exist_ok=True)
    path = _unique_path(directory, name)
    path.write_bytes(data)
    os.chmod(path, 0o600)
    url = f"/api/taptest/report/{code}/{name}"
    return {"url": url, "name": name, "size": len(data)}


@router.get("/report/{code}/{name}")
def download_report(code: str, name: str):
    target = (_REPORT_ROOT / _safe_part(code) / _safe_part(name)).resolve()
    root = _REPORT_ROOT.resolve()
    if not str(target).startswith(str(root) + os.sep) or not target.is_file():
        raise HTTPException(404, "report not found")
    return FileResponse(target, media_type="application/pdf", filename=name)
