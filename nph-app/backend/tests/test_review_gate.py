"""Opt-in shared-password gate (NPH_REVIEW_PASSWORD) and reasoning-model JSON robustness."""
from __future__ import annotations

import base64

import httpx
import pytest
from fastapi.testclient import TestClient

from nph_backend import config
from nph_backend.main import app
from nph_backend.services import pdf_report


def _basic(user: str, pwd: str) -> dict:
    return {"Authorization": "Basic " + base64.b64encode(f"{user}:{pwd}".encode()).decode()}


def test_gate_disabled_by_default():
    assert config.REVIEW_PASSWORD == ""
    with TestClient(app) as c:
        assert c.get("/api/patients").status_code == 200
        assert c.get("/api/health").json()["review_gate"] is False


def test_gate_blocks_without_password_and_keeps_health_open(monkeypatch):
    monkeypatch.setattr(config, "REVIEW_PASSWORD", "s3cret")
    with TestClient(app) as c:
        r = c.get("/api/patients")
        assert r.status_code == 401
        assert r.headers["www-authenticate"].startswith("Basic")
        assert c.get("/").status_code == 401
        h = c.get("/api/health")
        assert h.status_code == 200 and h.json()["review_gate"] is True


def test_gate_accepts_correct_password_only(monkeypatch):
    monkeypatch.setattr(config, "REVIEW_PASSWORD", "s3cret")
    with TestClient(app) as c:
        assert c.get("/api/patients", headers=_basic("reviewer", "s3cret")).status_code == 200
        assert c.get("/api/patients", headers=_basic("reviewer", "wrong")).status_code == 401
        assert c.get("/api/patients", headers=_basic("someone", "s3cret")).status_code == 401
        assert c.get("/api/patients", headers={"Authorization": "Basic not-base64!!"}).status_code == 401
        # POST routes are gated too
        assert c.post("/api/icp/manual", json={"p2p1": 1.0, "ttp": 0.2}).status_code == 401
        assert c.post("/api/icp/manual", json={"p2p1": 1.0, "ttp": 0.2}, headers=_basic("reviewer", "s3cret")).status_code == 200


def test_health_reports_llm_config_without_key(monkeypatch):
    monkeypatch.setattr(config, "LITELLM_URL", "https://router.huggingface.co")
    monkeypatch.setattr(config, "LITELLM_MODEL", "Qwen/Qwen3-8B")
    monkeypatch.setattr(config, "LITELLM_KEY", "hf_secret_value")
    with TestClient(app) as c:
        llm = c.get("/api/health").json()["llm"]
        assert llm == {"url": "https://router.huggingface.co", "model": "Qwen/Qwen3-8B", "key_configured": True}
        assert "hf_secret_value" not in c.get("/api/health").text


def test_llm_extract_strips_think_block(monkeypatch):
    """Qwen3-style reasoning output: a <think> block containing braces must not confuse the JSON parse."""
    content = ('<think>Let me look: {"p2p1": "maybe 1.1"} hmm, lying is 1.42 and standing 1.18.</think>\n'
               '```json\n{"positions": [{"position": "lying", "p2p1": 1.42, "ttp": 0.24},'
               ' {"position": "standing", "p2p1": 1.18, "ttp": null}], "summary": "ok"}\n```')

    def fake_post(self, url, json=None, headers=None):
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]},
                              request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx.Client, "post", fake_post)
    out = pdf_report.llm_extract("texto")
    assert [(r["position"], r["p2p1"], r["ttp"]) for r in out["positions"]] == [("lying", 1.42, 0.24), ("standing", 1.18, None)]
    assert out["summary"] == "ok"


@pytest.mark.parametrize("bad", ["<think>only thoughts</think>", "no json here"])
def test_llm_extract_without_json_raises(monkeypatch, bad):
    def fake_post(self, url, json=None, headers=None):
        return httpx.Response(200, json={"choices": [{"message": {"content": bad}}]}, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx.Client, "post", fake_post)
    with pytest.raises(ValueError):
        pdf_report.llm_extract("texto")


def test_gate_is_cors_friendly_for_the_native_shell(monkeypatch):
    """Cross-origin clients (Capacitor shell) must get preflights answered and CORS headers on 401s,
    even when NPH_CORS_ORIGINS is pinned to the PWA origin (the native origins come from the regex)."""
    from nph_backend import main as m
    monkeypatch.setattr(config, "REVIEW_PASSWORD", "s3cret")
    # Re-create the CORS layer with a pinned PWA origin, as in production.
    cors = next(mw for mw in app.user_middleware if mw.cls is m.CORSMiddleware)
    monkeypatch.setitem(cors.kwargs, "allow_origins", ["https://nph.example.org"])
    app.middleware_stack = None  # force Starlette to rebuild the stack with the new kwargs
    try:
        with TestClient(app) as c:
            for origin in ("https://localhost", "capacitor://localhost"):
                pre = c.options("/api/patients", headers={"Origin": origin, "Access-Control-Request-Method": "GET",
                                                          "Access-Control-Request-Headers": "authorization"})
                assert pre.status_code == 200, pre.text
                assert pre.headers.get("access-control-allow-origin") == origin
                assert "authorization" in pre.headers.get("access-control-allow-headers", "").lower()
                denied = c.get("/api/patients", headers={"Origin": origin})
                assert denied.status_code == 401
                assert denied.headers.get("access-control-allow-origin") == origin
                ok = c.get("/api/patients", headers={"Origin": origin, **_basic("reviewer", "s3cret")})
                assert ok.status_code == 200 and ok.headers.get("access-control-allow-origin") == origin
            # the pinned PWA origin works; an unrelated origin gets no CORS grant
            assert c.get("/api/health", headers={"Origin": "https://nph.example.org"}).headers.get("access-control-allow-origin") == "https://nph.example.org"
            assert c.get("/api/health", headers={"Origin": "https://evil.example"}).headers.get("access-control-allow-origin") is None
    finally:
        app.middleware_stack = None
