from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Optional

from sqlmodel import Field, Session, SQLModel, create_engine

from .config import DB_PATH

engine = create_engine(f"sqlite:///{DB_PATH}", connect_args={"check_same_thread": False})


class Patient(SQLModel, table=True):
    id: Optional[int] = Field(default=None, primary_key=True)
    code: str = Field(index=True, unique=True)  # pseudonymous code chosen by the clinician
    sex: str = ""
    birth_year: Optional[int] = None
    notes: str = ""
    created_at: datetime = Field(default_factory=datetime.utcnow)


class Record(SQLModel, table=True):
    """Generic assessment record: gait, cognition, imaging, icp."""

    id: Optional[int] = Field(default=None, primary_key=True)
    patient_code: str = Field(index=True)
    kind: str = Field(index=True)  # gait | cognition | imaging | icp
    # screening | pre_tap_test | post_tap_test | pre_op | post_op | follow_up
    # (legacy stored values: baseline, post_shunt — still readable)
    phase: str = "screening"
    created_at: datetime = Field(default_factory=datetime.utcnow)
    payload: str = "{}"  # JSON

    def data(self) -> dict[str, Any]:
        return json.loads(self.payload or "{}")


def init_db() -> None:
    SQLModel.metadata.create_all(engine)


def get_session():
    with Session(engine) as session:
        yield session
