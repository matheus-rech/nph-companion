from nph_backend.services.gait_analysis import analyze_tug, synthetic_tug, tap_test_response


def test_tug_phases_detected_regardless_of_phone_orientation():
    for rot in [(0.4, -0.7, 1.1), (2.0, 0.3, -0.5), (0.0, 0.0, 0.0)]:
        s = synthetic_tug(total_walk_s=5.0, cadence=90, turn_s=2.5, phone_rotation=rot)
        r = analyze_tug(s, include_series=False)
        assert r.ok, r.flags
        names = [p["name"] for p in r.phases]
        assert names == ["sit_to_stand", "walk_out", "turn_1", "walk_back", "turn_2", "sit_down"], names
        # protocol: sit 2 s, stand 1.5 s, walk 5, turn 2.5, walk 5, turn 2.25, sit 1.6 => ~17.9 s
        assert 16.0 < r.total_time_s < 19.5
        assert 14 <= r.steps_total <= 22
        assert 80 <= r.cadence_steps_per_min <= 100
        assert 2.0 <= r.turn1_duration_s <= 3.2


def test_tug_low_rate_and_noise():
    s = synthetic_tug(total_walk_s=8.0, cadence=70, turn_s=5.0, seed=5, noise=0.4, fs=30)
    r = analyze_tug(s, include_series=True)
    assert r.ok
    assert r.turn1_steps >= 3  # en bloc turning in a slow, long turn
    assert r.indicators["en_bloc_turning"] is True
    assert "t" in r.series and len(r.series["t"]) > 50


def test_tap_test_response_criteria():
    pre = {"total_time_s": 20.0, "steps_total": 30, "cadence_steps_per_min": 80.0, "gait_speed_m_s": 0.4}
    post = {"total_time_s": 17.0, "steps_total": 28, "cadence_steps_per_min": 85.0, "gait_speed_m_s": 0.5}
    r = tap_test_response(pre, post)
    assert r["responder_tug_10pct"] and not r["responder_tug_5s"] and r["responder"]
    same = tap_test_response(pre, pre)
    assert not same["responder"]
