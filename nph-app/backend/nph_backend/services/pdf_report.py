"""Extracao de valores de relatorio brain4care (PDF).

Pipeline: pypdf extrai o texto -> LLM (litellm) retorna JSON com P2/P1 e TTP
por posicao; regex serve de fallback quando o LLM nao esta acessivel.
"""
from __future__ import annotations

import json
import re

import httpx

from .. import config

POSITIONS = ("lying", "sitting", "standing")

# Mapa de rotulos de posicao (relatorios em PT/EN/ES) -> canonico
_POS_WORDS = {
    "lying": "lying", "decumbente": "lying", "deitado": "lying", "deitada": "lying", "supino": "lying", "supina": "lying", "prone": "lying",
    "sitting": "sitting", "sento": "sitting", "sentado": "sitting", "sentada": "sitting", "sent": "sitting", "semi": "sitting",
    "standing": "standing", "ortostatico": "standing", "ortostática": "standing", "ortostatika": "standing", "em pe": "standing", "em pé": "standing", "de pe": "standing", "de pé": "standing", "erect": "standing",
}


def extract_text(data: bytes) -> str:
    from pypdf import PdfReader  # import tardio: dependencia opcional em runtime
    reader = PdfReader(__import__("io").BytesIO(data))
    return "\n".join((page.extract_text() or "") for page in reader.pages)


def _num(s: str) -> float | None:
    try:
        v = float(s.replace(",", "."))
        return v
    except (ValueError, AttributeError):
        return None


def regex_candidates(text: str) -> list[dict]:
    """Melhor esforco sem LLM: procura blocos por posicao com P2/P1 e TTP."""
    low = text.lower()
    out: list[dict] = []
    # acha posicoes citadas
    pos_found = [canon for w, canon in _POS_WORDS.items() if w in low]
    for pos in pos_found:
        # janela em torno da primeira ocorrencia do rotulo da posicao
        m = re.search(re.escape(next(w for w, c in _POS_WORDS.items() if c == pos)), low)
        if not m:
            continue
        window = text[m.start(): m.start() + 1200]
        wl = window.lower()
        p2p1 = None
        ttp = None
        mp = re.search(r"(?:p2\s*/\s*p1|p2p1|ratio)[^\d]{0,30}([0-2](?:[.,]\d+)?)", wl)
        if mp:
            p2p1 = _num(mp.group(1))
        mt = re.search(r"(?:time\s*to\s*peak|ttp|tempo\s+de\s+pico)[^\d]{0,30}([0-1](?:[.,]\d+)?|0(?:[.,]\d+)?)", wl)
        if mt:
            ttp = _num(mt.group(1))
        if p2p1 is not None or ttp is not None:
            out.append({"position": pos, "p2p1": p2p1, "ttp": ttp})
    return out


_LLM_SYSTEM = (
    "You parse brain4care (non-invasive intracranial pressure) PDF reports. "
    "Return STRICT JSON only: {\"positions\": [{\"position\": \"lying\"|\"sitting\"|\"standing\", "
    "\"p2p1\": <number or null>, \"ttp\": <number or null>, \"heart_rate\": <number or null>, "
    "\"duration_min\": <number or null>}], \"summary\": \"<one line>\"}. "
    "p2p1 = P2/P1 amplitude ratio. ttp = time to peak, normalised 0-1. "
    "Include only positions actually present. Numbers as float with dot, never text."
)


def llm_extract(text: str) -> dict:
    # connect curto: se a ponte litellm estiver fora do ar, cai no fallback regex em
    # segundos em vez de segurar o upload por 90s (read generoso: o modelo pode demorar).
    payload = {
        "model": config.LITELLM_MODEL,
        "temperature": 0,
        "max_tokens": 900,
        "messages": [
            {"role": "system", "content": _LLM_SYSTEM},
            {"role": "user", "content": text[:24000]},
        ],
    }
    headers = {"Authorization": f"Bearer {config.LITELLM_KEY}"} if config.LITELLM_KEY else {}
    # read curto: se o gateway/modelo estiver lento ou fora, cai no fallback regex em
    # ~12s em vez de segurar o upload. (connect=3s: ponte caindo -> falha logo.)
    client = httpx.Client(timeout=httpx.Timeout(12.0, connect=3.0))
    try:
        r = client.post(f"{config.LITELLM_URL}/v1/chat/completions", json=payload, headers=headers)
        r.raise_for_status()
        content = r.json()["choices"][0]["message"]["content"]
    finally:
        client.close()
    # reasoning models (Qwen3 etc.) may prepend a <think>...</think> block that can itself contain
    # braces; drop it before looking for the JSON object. Some models also wrap JSON in code fences.
    content = re.sub(r"<think>.*?</think>", "", content, flags=re.S)
    m = re.search(r"\{.*\}", content, re.S)
    if not m:
        raise ValueError("LLM returned no JSON")
    data = json.loads(m.group(0))
    rows = []
    for row in data.get("positions", []):
        pos = row.get("position")
        if pos not in POSITIONS:
            pos = next((c for w, c in _POS_WORDS.items() if isinstance(pos, str) and w in pos.lower()), None)
            if pos not in POSITIONS:
                continue
        rows.append({
            "position": pos,
            "p2p1": _num(str(row["p2p1"])) if row.get("p2p1") not in (None, "null", "") else None,
            "ttp": _num(str(row["ttp"])) if row.get("ttp") not in (None, "null", "") else None,
            "heart_rate": row.get("heart_rate"),
            "duration_min": row.get("duration_min"),
        })
    if not rows:
        raise ValueError("LLM found no positions")
    return {"positions": rows, "summary": data.get("summary") or ""}


def parse_report(data: bytes) -> dict:
    """Extrai valores do PDF. method: llm | regex | none."""
    text = extract_text(data)
    if len(text.strip()) < 40:
        return {"method": "none", "positions": [], "summary": "Nenhum texto extrai do PDF (pode ser escaneado/sem camada de texto).", "text": ""}
    try:
        llm = llm_extract(text)
        return {"method": "llm", "positions": llm["positions"], "summary": llm["summary"], "text": text[:4000]}
    except Exception as e:
        cands = regex_candidates(text)
        if cands:
            return {"method": "regex", "positions": cands, "summary": f"Fallback por regex (LLM indisponivel: {e.__class__.__name__}).", "text": text[:4000]}
        return {"method": "none", "positions": [], "summary": f"Nenhum valor localizado. ({e.__class__.__name__}: {e})", "text": text[:4000]}
