from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlmodel import Session

from ..db import get_session
from ..schemas import CognitionCompareRequest, CognitionRequest
from ..services.cognition import score_cognition_session, tap_test_cognitive_response
from .patients import store_record

router = APIRouter(prefix="/api/cognition", tags=["cognition"])


@router.post("/score")
def score(body: CognitionRequest, session: Session = Depends(get_session)):
    res = {"raw": body.tests, "scored": score_cognition_session(body.tests)}
    if body.store and body.patient_code:
        res["record_id"] = store_record(session, body.patient_code, "cognition", body.phase, res)
    return res


@router.post("/compare")
def compare(body: CognitionCompareRequest):
    return tap_test_cognitive_response(body.pre, body.post)
