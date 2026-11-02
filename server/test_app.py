"""Testy backendu Flask: walidacja i ścieżki błędów, bez wywołań dostawcy.

`app.py` ustala PROVIDER/API_KEY przy imporcie, więc testy przeładowują moduł
(`importlib.reload`) z podmienionymi zmiennymi środowiskowymi. `load_dotenv`
jest wyciszone, żeby testy nie wczytały prawdziwego .env.
"""

import importlib

import dotenv
import pytest


@pytest.fixture
def app_with_key(monkeypatch):
    monkeypatch.setattr(dotenv, "load_dotenv", lambda *a, **k: None)
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-key-123")
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    import app as app_module

    importlib.reload(app_module)
    app_module.app.config.update(TESTING=True)
    return app_module


@pytest.fixture
def app_without_key(monkeypatch):
    monkeypatch.setattr(dotenv, "load_dotenv", lambda *a, **k: None)
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    import app as app_module

    importlib.reload(app_module)
    app_module.app.config.update(TESTING=True)
    return app_module


def test_status_reports_configured_provider(app_with_key):
    client = app_with_key.app.test_client()
    res = client.get("/api/llm/status")
    assert res.status_code == 200
    assert res.get_json() == {"configured": True, "provider": "openrouter"}


def test_status_reports_not_configured(app_without_key):
    client = app_without_key.app.test_client()
    res = client.get("/api/llm/status")
    assert res.status_code == 200
    assert res.get_json() == {"configured": False, "provider": None}


def test_llm_rejects_missing_tier(app_with_key):
    client = app_with_key.app.test_client()
    body = {"systemPrompt": "x", "userContent": "y"}
    res = client.post("/api/llm", json=body)
    assert res.status_code == 400


def test_llm_rejects_unknown_tier_value(app_with_key):
    client = app_with_key.app.test_client()
    body = {"tier": "ultra", "systemPrompt": "x", "userContent": "y"}
    res = client.post("/api/llm", json=body)
    assert res.status_code == 400


def test_llm_rejects_non_string_content(app_with_key):
    client = app_with_key.app.test_client()
    body = {"tier": "fast", "systemPrompt": 123, "userContent": "y"}
    res = client.post("/api/llm", json=body)
    assert res.status_code == 400


def test_llm_rejects_malformed_body(app_with_key):
    client = app_with_key.app.test_client()
    res = client.post(
        "/api/llm", data="nie-json", content_type="application/json"
    )
    assert res.status_code == 400


def test_llm_without_key_returns_503_even_for_valid_payload(app_without_key):
    client = app_without_key.app.test_client()
    body = {"tier": "fast", "systemPrompt": "x", "userContent": "y"}
    res = client.post("/api/llm", json=body)
    assert res.status_code == 503
    assert "klucza API" in res.get_json()["error"]["message"]


def test_timeout_is_clamped_to_safe_range(app_with_key):
    clamp = app_with_key.clamp_timeout
    assert clamp(120) == 120
    assert clamp(5) == app_with_key.MIN_TIMEOUT_SEC
    assert clamp(10_000) == app_with_key.MAX_TIMEOUT_SEC
    for bad in (None, "120", True, float("nan")):
        assert clamp(bad) == app_with_key.DEFAULT_TIMEOUT_SEC


def test_timeout_from_payload_reaches_upstream(app_with_key, monkeypatch):
    seen = {}

    class FakeResponse:
        status_code = 200
        content = b'{"choices": []}'
        headers = {}

    def fake_post(url, headers=None, json=None, timeout=None):
        seen["timeout"] = timeout
        return FakeResponse()

    monkeypatch.setattr(app_with_key.requests, "post", fake_post)
    client = app_with_key.app.test_client()
    body = {
        "tier": "reasoning",
        "systemPrompt": "x",
        "userContent": "y",
        "timeoutSec": 120,
    }
    res = client.post("/api/llm", json=body)
    assert res.status_code == 200
    assert seen["timeout"] == 120


def test_model_fallback_keys_match_known_models(app_with_key):
    # Klucze MODEL_FALLBACKS muszą być nazwami modeli z MODELS — literówka
    # wyłączyłaby fallback bez żadnego błędu.
    all_known_models = {
        m for tiers in app_with_key.MODELS.values() for m in tiers.values()
    }
    for key in app_with_key.MODEL_FALLBACKS:
        assert key in all_known_models
    for fallback_chain in app_with_key.MODEL_FALLBACKS.values():
        assert isinstance(fallback_chain, list) and len(fallback_chain) > 0
