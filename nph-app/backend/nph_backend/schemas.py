from __future__ import annotations

from typing import Any, Optional

from pydantic import BaseModel, Field


class PatientIn(BaseModel):
    code: str = Field(min_length=1, max_length=64)
    sex: str = ""
    birth_year: Optional[int] = None
    notes: str = ""


class ImuSample(BaseModel):
    t: float
    ax: float
    ay: float
    az: float
    gx: float = 0.0
    gy: float = 0.0
    gz: float = 0.0


class TugRequest(BaseModel):
    samples: list[ImuSample]
    walkway_m: float = 3.0
    gyro_units: str = "deg/s"
    include_series: bool = True
    patient_code: Optional[str] = None
    phase: str = "screening"
    store: bool = False


class TugCompareRequest(BaseModel):
    pre: dict[str, Any]
    post: dict[str, Any]


class WaveformRequest(BaseModel):
    t: list[float]
    amplitude: list[float]
    fs_hint: Optional[float] = None
    position: str = "lying"  # lying | sitting | standing
    patient_code: Optional[str] = None
    phase: str = "screening"
    store: bool = False


class ManualIcpRequest(BaseModel):
    p2p1: Optional[float] = None
    ttp: Optional[float] = None
    position: str = "lying"
    patient_code: Optional[str] = None
    phase: str = "screening"
    store: bool = False


class CognitionRequest(BaseModel):
    tests: dict[str, Any]
    patient_code: Optional[str] = None
    phase: str = "screening"
    store: bool = False


class CognitionCompareRequest(BaseModel):
    pre: dict[str, Any]
    post: dict[str, Any]


class RecordIn(BaseModel):
    patient_code: str
    kind: str
    phase: str = "screening"
    payload: dict[str, Any]
