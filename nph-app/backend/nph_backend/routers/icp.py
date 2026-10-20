from __future__ import annotations

from fastapi import APIRouter, Depends, UploadFile, File, Form
from sqlmodel import Session
import numpy as np

from ..db import get_session
from ..schemas import ManualIcpRequest, WaveformRequest
from ..services.icp_waveform import analyze_waveform, summarize_manual, synthetic_waveform
from ..services.pdf_report import parse_report
from .patients import store_record

router = APIRouter(prefix="/api/icp", tags=["brain4care"])


@router.post("/waveform/analyze")
def waveform_analyze(body: WaveformRequest, session: Session = Depends(get_session)):
    res = analyze_waveform(body.t, body.amplitude, body.fs_hint).to_dict()
    res["position"] = body.position
    if body.store and body.patient_code:
        res["record_id"] = store_record(session, body.patient_code, "icp", body.phase,
                                        {k: v for k, v in res.items() if k not in ("pulses",)})
    return res


@router.post("/waveform/upload")
async def waveform_upload(file: UploadFile = File(...), position: str = Form("lying"), fs_hint: float | None = Form(None),
                          patient_code: str | None = Form(None), phase: str = Form("screening"), store: bool = Form(False),
                          session: Session = Depends(get_session)):
    """CSV/TSV with time and amplitude columns (header optional). Single column = amplitude at fs_hint."""
    raw = (await file.read()).decode("utf-8", errors="ignore")
    t, x = parse_waveform_text(raw, fs_hint)
    res = analyze_waveform(t, x, fs_hint).to_dict()
    res["position"] = position
    if store and patient_code:
        res["record_id"] = store_record(session, patient_code, "icp", phase, {k: v for k, v in res.items() if k != "pulses"})
    return res


def parse_waveform_text(raw: str, fs_hint: float | None) -> tuple[list[float], list[float]]:
    rows = []
    for line in raw.splitlines():
        line = line.strip()
        if not line:
            continue
        parts = [p for p in line.replace(";", ",").replace("\t", ",").split(",") if p != ""]
        try:
            vals = [float(p) for p in parts]
        except ValueError:
            continue  # header
        rows.append(vals)
    if not rows:
        return [], []
    width = min(len(r) for r in rows)
    arr = np.array([r[:width] for r in rows], dtype=float)
    if width >= 2:
        t, x = arr[:, 0], arr[:, 1]
        if t.max() > 1e6:  # milliseconds epoch
            t = (t - t[0]) / 1000.0
        elif np.median(np.diff(t)) > 0.5:  # likely in ms
            t = t / 1000.0
        return t.tolist(), x.tolist()
    fs = fs_hint or 200.0
    x = arr[:, 0]
    return (np.arange(x.size) / fs).tolist(), x.tolist()


@router.post("/report/pdf")
async def report_pdf(file: UploadFile = File(...), position: str = Form("lying"), patient_code: str | None = Form(None),
                     phase: str = Form("screening"), store: bool = Form(False),
                     session: Session = Depends(get_session)):
    """Extrai P2/P1 e TTP do PDF do relatorio brain4care (texto -> LLM, fallback regex)."""
    data = await file.read()
    if not data or not data[:5].startswith(b"%PDF"):
        return {"error": "Arquivo nao e um PDF valido."}
    res = parse_report(data)
    # enriquece com a mesma interpretacao usada no caminho manual
    for row in res["positions"]:
        if row.get("p2p1") is not None:
            extra = summarize_manual(row.get("p2p1"), row.get("ttp"))
            row["interpretation"], row["compliance_status"] = extra["interpretation"], extra["compliance_status"]
    # store so quando ha exatamente uma posicao com valor (evita salvos ambiguos)
    if store and patient_code and len(res["positions"]) == 1:
        row = res["positions"][0]
        res["record_id"] = store_record(session, patient_code, "icp", phase, {
            "source": "pdf_report", "position": row["position"], "p2p1": row.get("p2p1"),
            "ttp": row.get("ttp"), "status": row.get("compliance_status"), "interpretation": row.get("interpretation"),
            "notes": f"PDF {file.filename} · {res['method']}"})
    res["filename"] = file.filename
    return res


@router.post("/manual")
def manual(body: ManualIcpRequest, session: Session = Depends(get_session)):
    res = summarize_manual(body.p2p1, body.ttp)
    res["position"] = body.position
    if body.store and body.patient_code:
        res["record_id"] = store_record(session, body.patient_code, "icp", body.phase, res)
    return res


@router.get("/demo")
def demo(p2p1: float = 0.8, hr: float = 70.0, seconds: float = 30.0):
    t, x = synthetic_waveform(p2p1=p2p1, hr_bpm=hr, duration_s=seconds)
    return {"t": t.round(4).tolist(), "amplitude": x.round(4).tolist(), "analysis": analyze_waveform(t, x).to_dict()}
