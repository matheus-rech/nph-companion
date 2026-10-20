from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlmodel import Session, select

from ..db import Record, get_session
from ..services.cognition import tap_test_cognitive_response
from ..services.gait_analysis import tap_test_response

router = APIRouter(prefix="/api/reports", tags=["reports"])


@router.get("/{code}/summary")
def summary(code: str, session: Session = Depends(get_session)):
    """Composite view: latest record per kind and phase plus tap-test responses."""
    rows = session.exec(select(Record).where(Record.patient_code == code).order_by(Record.created_at.asc())).all()
    latest: dict[str, dict[str, dict]] = {}
    for r in rows:
        latest.setdefault(r.kind, {})[r.phase] = {"id": r.id, "created_at": r.created_at, "payload": r.data()}
    out: dict = {"patient_code": code, "latest": latest, "tap_test": {}}
    g = latest.get("gait", {})
    g_pre = g.get("pre_tap_test") or g.get("baseline")  # legacy name still accepted
    if g_pre and "post_tap_test" in g:
        out["tap_test"]["gait"] = tap_test_response(g_pre["payload"], g["post_tap_test"]["payload"])
    c = latest.get("cognition", {})
    c_pre = c.get("pre_tap_test") or c.get("baseline")
    if c_pre and "post_tap_test" in c:
        out["tap_test"]["cognition"] = tap_test_cognitive_response(c_pre["payload"].get("scored", {}),
                                                                   c["post_tap_test"]["payload"].get("scored", {}))
    i = latest.get("icp", {})
    if i:
        out["icp"] = {phase: {"p2p1": v["payload"].get("p2p1_mean", v["payload"].get("p2p1")),
                              "ttp": v["payload"].get("ttp_mean", v["payload"].get("ttp")),
                              "status": v["payload"].get("compliance_status")} for phase, v in i.items()}
    im = latest.get("imaging", {})
    if im:
        out["imaging"] = {phase: v["payload"].get("assessment") for phase, v in im.items()}
    return out
