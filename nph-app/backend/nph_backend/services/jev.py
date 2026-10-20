"""Server-side client for TypeSafe System One (model: Jev).

The API key never leaves this server: the browser only talks to our /api/decision
endpoint, and this module is the only place that speaks to TypeSafe.

Security: outbound calls are locked to a single public HTTPS host. Before every
request the host is re-validated against the allowlist and its resolved IPs are
rejected if they are loopback, private, link-local or reserved (SSRF guard).
"""
from __future__ import annotations

import ipaddress
import os
import socket
from typing import Any
from urllib.parse import urlparse

API_HOST = os.environ.get("TYPESAFE_HOST", "api.typesafe.ai")
API_URL = f"https://{API_HOST}/v1/systemone"
MODEL = os.environ.get("TYPESAFE_MODEL", "jev-latest")
API_KEY_ENV = "TYPESAFE_API_KEY"
TIMEOUT_S = float(os.environ.get("TYPESAFE_TIMEOUT_S", "45"))

# Key override, set from the app UI (Decision tab → Jev settings) and loaded
# back at startup. Empty = fall through to the TYPESAFE_API_KEY environment
# variable. The value never travels back to the browser — only a source label
# and the last four characters do.
_runtime_key = ""


def set_runtime_key(key: str) -> None:
    global _runtime_key
    _runtime_key = (key or "").strip()


def _key() -> str:
    return _runtime_key or os.environ.get(API_KEY_ENV, "")


def key_source() -> str:
    """'app' = key saved through the app UI, 'env' = environment, 'none'."""
    return "app" if _runtime_key else ("env" if os.environ.get(API_KEY_ENV) else "none")


def key_tail() -> str:
    """Last four characters of the effective key, for UI confirmation only."""
    k = _key()
    return f"…{k[-4:]}" if len(k) >= 4 else ""


def configured() -> bool:
    return bool(_key())


def test_key(key: str = "") -> str:
    """One minimal question; returns the model id, raises JevError otherwise."""
    return ask(
        {"ping": True},
        {"ok": {"type": "noul", "instructions": "Answer true.",
                "criteria": {"true": "yes", "false": "no"}}},
        key=key,
    ).get("model", MODEL)


class JevError(RuntimeError):
    """Raised when TypeSafe cannot be reached or rejects the request."""


def _assert_safe_outbound(url: str) -> None:
    """Only https, only the allowlisted public API host, only public IPs."""
    p = urlparse(url)
    if p.scheme != "https":
        raise JevError(f"refusing non-https outbound URL ({p.scheme or 'no scheme'})")
    host = p.hostname or ""
    if host != API_HOST:
        raise JevError(f"outbound host {host!r} is not allowlisted (expected {API_HOST!r})")
    try:
        infos = socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise JevError(f"cannot resolve {host!r}: {exc}")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if (ip.is_loopback or ip.is_private or ip.is_reserved
                or ip.is_link_local or ip.is_unspecified):
            raise JevError(f"{host!r} resolved to non-public address {ip}")


def ask(state: Any, questions: dict[str, dict], timeout: float | None = None,
        key: str = "") -> dict:
    """Send one System One request and return the parsed JSON response.

    `state` is anything JSON-serialisable (string or object); `questions` is the
    {id: question} map. `key`, when given, tests a key without making it the
    effective one. Raises JevError on any failure so callers can degrade
    gracefully instead of breaking the API.
    """
    key = (key or "").strip() or _key()
    if not key:
        raise JevError(f"Jev not configured: save a key in the app (Decision tab) or set the {API_KEY_ENV} environment variable on the server")

    import httpx

    _assert_safe_outbound(API_URL)
    body = {"state": state, "model": MODEL, "questions": questions}
    try:
        resp = httpx.post(
            API_URL,
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            json=body,
            timeout=timeout or TIMEOUT_S,
        )
    except httpx.HTTPError as exc:
        raise JevError(f"Jev request failed: {exc}") from exc

    if resp.status_code in (429, 529):
        raise JevError(f"Jev temporarily unavailable (HTTP {resp.status_code}); try again shortly")
    if resp.status_code == 401:
        raise JevError("Jev rejected the API key (HTTP 401)")
    if resp.status_code != 200:
        raise JevError(f"Jev HTTP {resp.status_code}: {resp.text[:300]}")
    try:
        return resp.json()
    except ValueError as exc:
        raise JevError(f"Jev returned non-JSON: {resp.text[:300]}") from exc
