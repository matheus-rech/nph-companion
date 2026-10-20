"""Testes do endpoint de upload de PDF de relatorio brain4care (/api/icp/report/pdf).

O LLM (litellm) e mockado; o caminho regex e testado de verdade.
"""
import io
import time

import pytest
from fastapi.testclient import TestClient

from nph_backend import config
from nph_backend.main import app
from nph_backend.services import pdf_report


def _pdf_bytes(text: str) -> bytes:
    """PDF minimal de 1 pagina com camada de texto (Helvetica)."""
    esc = text.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")
    lines = [l for l in esc.split("\n")]
    stream = "BT /F1 11 Tf 50 780 Td 14 TL\n" + "".join(f"({l}) Tj T*\n" for l in lines) + "ET"
    stream_b = stream.encode("latin-1", "replace")
    objs = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        b"5 0 obj\n<< /Length " + str(len(stream_b)).encode() + b" >>\nstream\n" + stream_b + b"\nendstream\nendobj\n",
    ]
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets = []
    for o in objs:
        offsets.append(out.tell())
        out.write(o)
    xref = out.tell()
    out.write(b"xref\n0 6\n0000000000 65535 f \n")
    for off in offsets:
        out.write(f"{off:010d} 00000 n \n".encode())
    out.write(b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + str(xref).encode() + b"\n%%EOF")
    return out.getvalue()


SAMPLE_REPORT = (
    "brain4care non-invasive ICP report\n"
    "Lying  - P2/P1: 1.28  - Time to peak: 0.24  - Heart rate: 71 bpm  - Duration: 5 min\n"
    "Sitting  - P2/P1: 1.10  - Time to peak: 0.20  - Heart rate: 74 bpm  - Duration: 5 min\n"
    "Standing  - P2/P1: 0.95  - Time to peak: 0.18  - Heart rate: 79 bpm  - Duration: 5 min\n"
)


def test_endpoint_llm_path(monkeypatch):
    monkeypatch.setattr(
        pdf_report, "llm_extract",
        lambda text: {"positions": [
            {"position": "lying", "p2p1": 1.28, "ttp": 0.24, "heart_rate": 71, "duration_min": 5},
        ], "summary": "1 posicao"},
    )
    with TestClient(app) as c:
        r = c.post("/api/icp/report/pdf", files={"file": ("relatorio.pdf", _pdf_bytes(SAMPLE_REPORT), "application/pdf")})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["method"] == "llm"
    row = j["positions"][0]
    assert row["position"] == "lying" and row["p2p1"] == 1.28
    # interpretacao enriquecida com os mesmos thresholds do caminho manual
    assert row["compliance_status"] == "preserved"
    assert "interpretation" in row


def test_endpoint_regex_fallback(monkeypatch):
    def boom(text):
        raise RuntimeError("llm fora do ar")
    monkeypatch.setattr(pdf_report, "llm_extract", boom)
    with TestClient(app) as c:
        r = c.post("/api/icp/report/pdf", files={"file": ("relatorio.pdf", _pdf_bytes(SAMPLE_REPORT), "application/pdf")})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["method"] == "regex"
    by_pos = {p["position"]: p for p in j["positions"]}
    assert by_pos["lying"]["p2p1"] == pytest.approx(1.28, abs=0.01)
    assert by_pos["sitting"]["p2p1"] == pytest.approx(1.10, abs=0.01)
    assert by_pos["standing"]["p2p1"] == pytest.approx(0.95, abs=0.01)
    assert by_pos["lying"]["ttp"] == pytest.approx(0.24, abs=0.01)


def test_endpoint_rejects_non_pdf():
    with TestClient(app) as c:
        r = c.post("/api/icp/report/pdf", files={"file": ("x.txt", b"nao e pdf", "text/plain")})
    assert r.status_code == 200
    assert "error" in r.json()


def test_endpoint_pdf_without_text_layer():
    with TestClient(app) as c:
        r = c.post("/api/icp/report/pdf", files={"file": ("vazio.pdf", _pdf_bytes(""), "application/pdf")})
    j = r.json()
    assert j["method"] == "none" and j["positions"] == []


def test_llm_connect_failure_is_fast(monkeypatch):
    """Ponte litellm caindo (porta blackhole) nao pode segurar o request 90s:
    connect timeout curto -> fallback regex sem dor."""
    monkeypatch.setattr(config, "LITELLM_URL", "http://10.255.255.1:8103")
    t0 = time.monotonic()
    try:
        pdf_report.llm_extract("texto qualquer")
        raise AssertionError("deveria ter falhado")
    except Exception:
        elapsed = time.monotonic() - t0
    assert elapsed < 6, f"connect demorou {elapsed:.1f}s (esperado < 6s: connect=3s)"
