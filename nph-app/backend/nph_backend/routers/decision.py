"""Decision support (TypeSafe / Jev).

Combines a patient's stored assessments (gait TUG, imaging, cognition, ICP) with
an optional clinician note into one System One request. The model returns typed
judgments with probabilities — the app shows them as decision support, never as
a diagnosis: the final call belongs to the treating clinician.

The Jev API key can be managed from the app UI: POST /api/decision/config
writes it to a JSON file under the data volume (chmod 600), which overrides the
TYPESAFE_API_KEY environment variable. The key itself never leaves the server —
the UI only ever receives a source label and the last four characters.
"""
from __future__ import annotations

import json
import os
from datetime import datetime
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, select

from ..db import Patient, Record, get_session
from ..services import jev

router = APIRouter(prefix="/api/decision", tags=["decision"])

DISCLAIMER = ("Decision support for the NPH workflow — not a diagnosis. "
              "The final judgment belongs to the treating clinician.")

SETTINGS_PATH = Path(os.environ.get("NPH_DATA_DIR", "/data")) / "jev_settings.json"

QUESTIONS: dict[str, dict] = {
    "overall": {
        "type": "choice",
        "instructions": (
            "You are supporting a clinician planning shunt treatment for suspected normal pressure "
            "hydrocephalus (NPH). Using the patient's stored assessments (gait TUG, imaging, "
            "cognition, intracranial pressure) and any clinician note, give the single most "
            "defensible overall assessment. Consider the classic triad (gait disturbance, urinary "
            "incontinence, cognitive decline), any tap test (CSF removal) response, and imaging "
            "features (Evans index, callosal angle, DESH pattern). Do not invent data that is not "
            "in the state."
        ),
        "criteria": {
            "likely_responder": (
                "Strong converging evidence: clear functional improvement after CSF removal, "
                "imaging consistent with NPH, or a clearly positive clinical profile"
            ),
            "possible": "Mixed or partial evidence: some supportive findings, but key data is missing or contradictory",
            "unlikely": (
                "Evidence points against NPH as the main cause, or the tap test response was "
                "negative, or findings are better explained by another condition"
            ),
            "insufficient_data": "Too little objective data to compare (fewer than two meaningful assessments)",
        },
    },
    "tap_test": {
        "type": "choice",
        "instructions": (
            "Did this patient show a tap test (CSF removal) response? If a taptest record is stored "
            "it is the primary evidence: read its clinician judgment (responder / non_responder / "
            "inconclusive / pending), its TUG change (pre vs post drainage) and the checklist of "
            "reported improvements (gait, balance, continence, cognition). Otherwise compare the "
            "pre_tap_test (legacy: baseline) and post_tap_test assessments (TUG time, gait speed, cognition scores) when "
            "both exist. Meaningful improvement should be clinically relevant, not just numerically "
            "different. A 'pending' judgment or a record without objective numbers is not by itself "
            "a responder."
        ),
        "criteria": {
            "responder": "Clear functional improvement after CSF removal in gait, cognition, or both (clinician judged it positive or the objective numbers support it)",
            "non_responder": "No meaningful improvement after CSF removal (clinician judged it negative, or there is objective data but it did not improve)",
            "no_data": "No tap test was done or no taptest / post_tap_test data is stored for this patient",
        },
    },
    "urgent_review": {
        "type": "noul",
        "instructions": (
            "Should a clinician review this patient's record urgently, based on red flags such as "
            "rapidly worsening gait or cognition across stored visits, severe functional "
            "impairment, or abnormally high intracranial pressure values?"
        ),
        "criteria": {
            "true": "Red flags are present or there is strong concern in the stored data",
            "false": "No urgent red flags in the stored data",
        },
    },
    "impairment": {
        "type": "score",
        "instructions": (
            "Rate the patient's current functional impairment using the stored gait, cognition "
            "and intracranial pressure data plus the clinician note. Grade the current state, not "
            "the best or worst single measurement."
        ),
        "criteria": [
            "minimal: walks independently at a normal pace and performs daily tasks without help",
            "mild: walks slower and more carefully; occasional help with complex tasks",
            "moderate: needs help with some daily tasks; falls or near-falls reported",
            "severe: depends on others for most daily tasks; frequent falls or largely immobile",
        ],
    },
}

_MAX_RECORDS_PER_SLOT = 3   # latest N records kept per (kind, phase)
_MAX_PAYLOAD_CHARS = 4000   # per record payload


# ── settings (key + on/off), stored server-side only ─────────────────


def _load_cfg() -> dict:
    try:
        return json.loads(SETTINGS_PATH.read_text())
    except (OSError, ValueError):
        return {}


def _save_cfg(cfg: dict) -> None:
    SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
    SETTINGS_PATH.write_text(json.dumps(cfg, indent=2))
    os.chmod(SETTINGS_PATH, 0o600)


def _enabled() -> bool:
    return bool(_load_cfg().get("enabled", True))


def status() -> dict:
    return {
        "configured": jev.configured(),
        "enabled": _enabled(),
        "key_source": jev.key_source(),
        "key_tail": jev.key_tail(),
        "model": jev.MODEL,
        "disclaimer": DISCLAIMER,
    }


# ── request models ───────────────────────────────────────────────────


class ClientPatient(BaseModel):
    code: str
    sex: Optional[str] = None
    birth_year: Optional[int] = None
    notes: Optional[str] = None


ClientRecordKind = Literal["gait", "urinary", "cognition", "imaging", "icp", "taptest"]
# Legacy phase names (baseline, post_shunt) stay accepted: stored records and
# older clients still send them, and rejecting them would 422 a Jev run.
ClientRecordPhase = Literal["screening", "pre_tap_test", "post_tap_test", "pre_op", "post_op", "follow_up", "baseline", "post_shunt"]


class ClientRecord(BaseModel):
    kind: ClientRecordKind
    phase: ClientRecordPhase
    at: str
    data: dict[str, Any]


class DecisionRequest(BaseModel):
    patient_code: Optional[str] = None
    note: str = Field(default="", max_length=2000)
    # Records captured in the PWA (IndexedDB), so a decision works even when
    # the server's own database has never been filled.
    patient: Optional[ClientPatient] = None
    records: list[ClientRecord] = Field(default_factory=list)


class ConfigRequest(BaseModel):
    enabled: Optional[bool] = None
    api_key: Optional[str] = None   # new key; empty string clears the saved key


class TestRequest(BaseModel):
    api_key: str = ""               # empty = test the currently effective key


# ── state building ───────────────────────────────────────────────────


def _trim_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Drop oversized fields so one noisy record cannot blow the token budget."""
    out: dict[str, Any] = {}
    for k, v in (payload or {}).items():
        s = json.dumps(v, default=float)
        if len(s) > _MAX_PAYLOAD_CHARS:
            if isinstance(v, (list, dict)):
                continue  # a whole series/blob adds nothing to a judgment
            out[k] = s[:_MAX_PAYLOAD_CHARS] + "…"
        else:
            out[k] = v
    return out


def _group_records(rows: list[tuple[str, str, str, dict[str, Any]]]) -> dict[str, dict[str, list[dict]]]:
    """(kind, phase, at, data) tuples → {kind: {phase: [{at, data}]}} keeping the
    latest _MAX_RECORDS_PER_SLOT per slot; rows must arrive newest first."""
    grouped: dict[str, dict[str, list[dict]]] = {}
    for kind, phase, at, data in rows:
        slot = grouped.setdefault(kind, {}).setdefault(phase, [])
        if len(slot) < _MAX_RECORDS_PER_SLOT:
            slot.append({"at": at, "data": _trim_payload(data)})
    return {kind: dict(phases) for kind, phases in sorted(grouped.items())}


def _patient_state(session: Session, patient: Patient, note: str) -> dict[str, Any]:
    rows = session.exec(
        select(Record).where(Record.patient_code == patient.code)
        .order_by(Record.created_at.desc())
    ).all()
    state: dict[str, Any] = {
        "patient": {
            "code": patient.code,
            "sex": patient.sex or None,
            "birth_year": patient.birth_year,
            "notes": patient.notes or None,
        },
        "records": _group_records(
            [(r.kind, r.phase, r.created_at.isoformat(timespec="seconds"), r.data()) for r in rows]
        ),
    }
    if note.strip():
        state["clinician_note"] = note.strip()
    return state


def _client_state(patient: ClientPatient, records: list[ClientRecord], note: str) -> dict[str, Any]:
    ordered = sorted(records, key=lambda r: r.at, reverse=True)
    state: dict[str, Any] = {
        "patient": {
            "code": patient.code,
            "sex": patient.sex or None,
            "birth_year": patient.birth_year,
            "notes": patient.notes or None,
        },
        "records": _group_records([(r.kind, r.phase, r.at, r.data) for r in ordered]),
    }
    if note.strip():
        state["clinician_note"] = note.strip()
    return state


# ── routes ───────────────────────────────────────────────────────────


@router.get("/status")
def decision_status():
    return status()


@router.post("/config")
def decision_config(body: ConfigRequest):
    cfg = _load_cfg()
    if body.enabled is not None:
        cfg["enabled"] = bool(body.enabled)
    if body.api_key is not None:
        k = body.api_key.strip()
        if k:
            cfg["api_key"] = k
        else:
            cfg.pop("api_key", None)
    _save_cfg(cfg)
    jev.set_runtime_key(cfg.get("api_key", ""))
    return status()


@router.post("/test")
def decision_test(body: TestRequest):
    try:
        model = jev.test_key(body.api_key)
    except jev.JevError as exc:
        return {"ok": False, "error": str(exc)}
    return {"ok": True, "model": model}


@router.post("")
def decide(body: DecisionRequest, session: Session = Depends(get_session)):
    if not _enabled():
        raise HTTPException(400, "Jev is turned off — enable it in the Decision tab settings")

    if body.records or body.patient is not None:
        if body.patient is None:
            raise HTTPException(400, "client records need patient info")
        state = _client_state(body.patient, body.records, body.note)
        patient_code = body.patient.code
    else:
        patient: Patient | None = None
        if body.patient_code:
            patient = session.exec(select(Patient).where(Patient.code == body.patient_code)).first()
            if patient is None:
                raise HTTPException(404, f"unknown patient {body.patient_code!r}")
        if patient is None and not body.note.strip():
            raise HTTPException(400, "give a patient_code or a note (or both)")
        state = _patient_state(session, patient, body.note) if patient else {"clinician_note": body.note.strip()}
        patient_code = patient.code if patient else None

    try:
        out = jev.ask(state, QUESTIONS)
    except jev.JevError as exc:
        raise HTTPException(502, str(exc))

    return {
        "patient_code": patient_code,
        "model": out.get("model"),
        "answers": out.get("answers", {}),
        "usage": out.get("usage"),
        "state_used": state,
        "generated_at": datetime.utcnow().isoformat(timespec="seconds") + "Z",
        "disclaimer": DISCLAIMER,
    }
