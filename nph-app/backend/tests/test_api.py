import io

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from nph_backend.main import app
from nph_backend.services.gait_analysis import synthetic_tug
from nph_backend.services.icp_waveform import P2P1_HIGH, P2P1_NORMAL_MAX, synthetic_waveform
from tests.phantoms import axial_ct_phantom

client = TestClient(app)


def test_health():
    with TestClient(app) as c:
        r = c.get("/api/health")
        assert r.status_code == 200 and r.json()["status"] == "ok"


def test_end_to_end_patient_flow():
    with TestClient(app) as c:
        assert c.post("/api/patients", json={"code": "P001", "sex": "M", "birth_year": 1950}).status_code == 201
        # gait baseline and post tap test
        pre = c.post("/api/gait/tug/analyze", json={"samples": synthetic_tug(total_walk_s=7, cadence=75, turn_s=4),
                                                    "patient_code": "P001", "phase": "baseline", "store": True,
                                                    "include_series": False})
        assert pre.status_code == 200 and pre.json()["ok"]
        post = c.post("/api/gait/tug/analyze", json={"samples": synthetic_tug(total_walk_s=4, cadence=100, turn_s=2),
                                                     "patient_code": "P001", "phase": "post_tap_test", "store": True,
                                                     "include_series": False})
        assert post.status_code == 200
        # cognition
        tests = {"stroop": {"median_rt_congruent_ms": 800, "median_rt_incongruent_ms": 1400, "accuracy_incongruent": 0.8},
                 "tmt": {"tmt_a_s": 90, "tmt_b_s": 240}, "one_back": {"hits": 12, "misses": 4, "false_alarms": 5,
                                                                        "correct_rejections": 19, "median_rt_ms": 900},
                 "scales": {"mmse": 24, "inphgs_gait": 3, "inphgs_cognition": 2, "inphgs_urinary": 2}}
        r = c.post("/api/cognition/score", json={"tests": tests, "patient_code": "P001", "phase": "baseline", "store": True})
        assert r.status_code == 200 and r.json()["scored"]["scales"]["inphgs_total"] == 7
        tests2 = {"stroop": {"median_rt_congruent_ms": 780, "median_rt_incongruent_ms": 1150, "accuracy_incongruent": 0.9},
                  "tmt": {"tmt_a_s": 70, "tmt_b_s": 190}, "one_back": {"hits": 14, "misses": 2, "false_alarms": 3,
                                                                        "correct_rejections": 21, "median_rt_ms": 800}}
        r = c.post("/api/cognition/score", json={"tests": tests2, "patient_code": "P001", "phase": "post_tap_test", "store": True})
        assert r.status_code == 200
        # icp — bands follow the implemented thresholds (green <= P2P1_NORMAL_MAX, yellow <= P2P1_HIGH, red above).
        # A P2-dominant waveform clearly above the red threshold must come out as "reduced".
        assert (P2P1_NORMAL_MAX, P2P1_HIGH) == (1.3, 1.5)
        t, x = synthetic_waveform(p2p1=P2P1_HIGH + 0.1, duration_s=20)
        r = c.post("/api/icp/waveform/analyze", json={"t": t.tolist(), "amplitude": x.tolist(), "patient_code": "P001",
                                                      "phase": "baseline", "store": True, "position": "lying"})
        assert r.status_code == 200 and r.json()["compliance_status"] == "reduced"
        assert r.json()["p2p1_mean"] > P2P1_HIGH
        # 1.25 sits inside the green band (it was previously, wrongly, expected to be "reduced").
        t_g, x_g = synthetic_waveform(p2p1=1.25, duration_s=20)
        r = c.post("/api/icp/waveform/analyze", json={"t": t_g.tolist(), "amplitude": x_g.tolist()})
        assert r.status_code == 200 and r.json()["compliance_status"] == "preserved"
        assert r.json()["p2p1_mean"] <= P2P1_NORMAL_MAX
        # and the yellow band in between
        r = c.post("/api/icp/manual", json={"p2p1": 1.4, "ttp": 0.22})
        assert r.json()["compliance_status"] == "borderline"
        csv = "\n".join(f"{ti:.4f},{xi:.4f}" for ti, xi in zip(t, x))
        r = c.post("/api/icp/waveform/upload", files={"file": ("w.csv", csv.encode(), "text/csv")}, data={"position": "sitting"})
        assert r.status_code == 200 and r.json()["n_pulses"] > 10
        r = c.post("/api/icp/manual", json={"p2p1": 0.9, "ttp": 0.15})
        assert r.json()["compliance_status"] == "preserved"
        # imaging via PNG upload of a CT-like phantom (8 bit, so treated as generic image)
        ph = axial_ct_phantom(evans=0.36)
        disp = np.clip((ph - 0) / 80, 0, 1) * 255
        buf = io.BytesIO()
        Image.fromarray(disp.astype(np.uint8)).save(buf, format="PNG")
        r = c.post("/api/imaging/assess", files={"file": ("slice.png", buf.getvalue(), "image/png")},
                   data={"plane": "axial", "sequence": "t1", "patient_code": "P001", "phase": "baseline", "store": "true"})
        assert r.status_code == 200, r.text
        j = r.json()
        assert j["features"]["evans_index"] is not None
        assert abs(j["features"]["evans_index"] - 0.36) < 0.06, j["features"]
        assert j["overlay_png"].startswith("data:image/png")
        r = c.post("/api/imaging/assess-features", json={"evans_index": 0.37, "callosal_angle_deg": 68, "desh_ratio": 2.2})
        assert r.json()["assessment"]["probability"] > 0.8
        # summary report
        r = c.get("/api/reports/P001/summary")
        assert r.status_code == 200
        s = r.json()
        assert s["tap_test"]["gait"]["responder"] is True
        assert s["tap_test"]["cognition"]["executive_psychomotor_improvement_pct"] > 0
        assert "baseline" in s["icp"] and "baseline" in s["imaging"]
        assert s["icp"]["baseline"]["status"] == "reduced"
        recs = c.get("/api/patients/P001/records").json()
        assert len(recs) >= 5
