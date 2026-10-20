import pytest

from nph_backend.services.icp_waveform import analyze_waveform, interpret, synthetic_waveform


@pytest.mark.parametrize("ratio,status", [(0.7, "preserved"), (1.4, "borderline"), (1.7, "reduced")])
def test_p2p1_recovered_from_synthetic_waveform(ratio, status):
    t, x = synthetic_waveform(p2p1=ratio, hr_bpm=72, duration_s=40, seed=1)
    r = analyze_waveform(t, x)
    assert r.ok and r.n_pulses > 30
    assert abs(r.heart_rate_bpm - 72) < 2
    assert abs(r.p2p1_mean - ratio) < 0.08, r.to_dict()
    assert r.compliance_status == status
    assert r.mean_pulse["amp"]


def test_interpret_thresholds():
    assert interpret(0.8, 0.1)[1] == "preserved"
    assert interpret(1.05, 0.25)[1] == "preserved"
    assert interpret(1.3, 0.3)[1] == "preserved"      # boundary: up to 1.3 stays green
    assert interpret(1.35, 0.3)[1] == "borderline"
    assert interpret(1.5, 0.3)[1] == "borderline"     # boundary: up to 1.5 stays yellow
    assert interpret(1.6, 0.3)[1] == "reduced"
    assert interpret(None, None)[1] == "indeterminate"


def test_short_waveform_rejected():
    r = analyze_waveform([0, 0.1], [0, 1])
    assert not r.ok
