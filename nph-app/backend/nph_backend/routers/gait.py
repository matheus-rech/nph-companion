from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlmodel import Session

from ..db import get_session
from ..schemas import TugCompareRequest, TugRequest
from ..services.gait_analysis import analyze_tug, synthetic_tug, tap_test_response
from .patients import store_record

router = APIRouter(prefix="/api/gait", tags=["gait"])


@router.post("/tug/analyze")
def tug_analyze(body: TugRequest, session: Session = Depends(get_session)):
    samples = [s.model_dump() for s in body.samples]
    res = analyze_tug(samples, walkway_m=body.walkway_m, gyro_units=body.gyro_units,
                      include_series=body.include_series).to_dict()
    if body.store and body.patient_code:
        res["record_id"] = store_record(session, body.patient_code, "gait", body.phase,
                                        {k: v for k, v in res.items() if k != "series"})
    return res


@router.post("/tug/compare")
def tug_compare(body: TugCompareRequest):
    return tap_test_response(body.pre, body.post)


@router.get("/tug/demo")
def tug_demo(total_walk_s: float = 5.0, cadence: float = 90.0, turn_s: float = 2.5, seed: int = 0):
    samples = synthetic_tug(total_walk_s=total_walk_s, cadence=cadence, turn_s=turn_s, seed=seed)
    return {"samples": samples, "analysis": analyze_tug(samples).to_dict()}
