from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from ..db import Patient, Record, get_session
from ..schemas import PatientIn, RecordIn

router = APIRouter(prefix="/api/patients", tags=["patients"])


@router.get("")
def list_patients(session: Session = Depends(get_session)):
    return session.exec(select(Patient).order_by(Patient.created_at.desc())).all()


@router.post("", status_code=201)
def create_patient(body: PatientIn, session: Session = Depends(get_session)):
    existing = session.exec(select(Patient).where(Patient.code == body.code)).first()
    if existing:
        for k, v in body.model_dump().items():
            setattr(existing, k, v)
        session.add(existing)
        session.commit()
        session.refresh(existing)
        return existing
    p = Patient(**body.model_dump())
    session.add(p)
    session.commit()
    session.refresh(p)
    return p


@router.get("/{code}/records")
def list_records(code: str, kind: str | None = None, session: Session = Depends(get_session)):
    q = select(Record).where(Record.patient_code == code)
    if kind:
        q = q.where(Record.kind == kind)
    rows = session.exec(q.order_by(Record.created_at.desc())).all()
    return [{"id": r.id, "kind": r.kind, "phase": r.phase, "created_at": r.created_at, "payload": r.data()} for r in rows]


@router.post("/{code}/records", status_code=201)
def add_record(code: str, body: RecordIn, session: Session = Depends(get_session)):
    if body.patient_code != code:
        raise HTTPException(400, "patient code mismatch")
    r = Record(patient_code=code, kind=body.kind, phase=body.phase, payload=json.dumps(body.payload))
    session.add(r)
    session.commit()
    session.refresh(r)
    return {"id": r.id}


@router.delete("/{code}/records/{record_id}", status_code=204)
def delete_record(code: str, record_id: int, session: Session = Depends(get_session)):
    r = session.get(Record, record_id)
    if not r or r.patient_code != code:
        raise HTTPException(404, "record not found")
    session.delete(r)
    session.commit()
    return None


def store_record(session: Session, code: str, kind: str, phase: str, payload: dict) -> int:
    r = Record(patient_code=code, kind=kind, phase=phase, payload=json.dumps(payload, default=float))
    session.add(r)
    session.commit()
    session.refresh(r)
    return int(r.id)  # type: ignore[arg-type]
