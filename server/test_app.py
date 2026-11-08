"""Testy backendu: walidacja i ścieżki błędów bez wywołań dostawcy."""

from typing import Any

import pytest
import requests
from flask.testing import FlaskClient

import config
import llm_service
from app import create_app
from config import Settings

CONFIGURED = Settings(provider="openrouter", api_key="test-key-123")
NOT_CONFIGURED = Settings(provider=None, api_key=None)
VALID_BODY = {"tier": "fast", "systemPrompt": "x", "userContent": "y"}


class FakeResponse:
    def __init__(self, status_code: int = 200) -> None:
        self.status_code = status_code
        self.content = b'{"choices": []}'
        self.headers: dict[str, str] = {}


def make_client(settings: Settings) -> FlaskClient:
    flask_app = create_app(settings)
    flask_app.config.update(TESTING=True)
    return flask_app.test_client()


@pytest.fixture
def client() -> FlaskClient:
    return make_client(CONFIGURED)


@pytest.fixture
def client_without_key() -> FlaskClient:
    return make_client(NOT_CONFIGURED)


@pytest.fixture
def upstream_calls(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    def fake_post(url: str, **kwargs: Any) -> FakeResponse:
        calls.append({"url": url, **kwargs})
        return FakeResponse()

    monkeypatch.setattr(requests, "post", fake_post)
    return calls


def test_settings_prefer_openrouter(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "or-key")
    monkeypatch.setenv("GROQ_API_KEY", "groq-key")
    settings = Settings.from_env()
    assert settings.provider == "openrouter"
    assert settings.api_key == "or-key"


def test_settings_fall_back_to_groq(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.setenv("GROQ_API_KEY", "groq-key")
    assert Settings.from_env().provider == "groq"


def test_settings_without_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    settings = Settings.from_env()
    assert settings.provider is None
    assert not settings.configured


def test_status_reports_configured_provider(client: FlaskClient) -> None:
    res = client.get("/api/llm/status")
    assert res.status_code == 200
    assert res.get_json() == {"configured": True, "provider": "openrouter"}


def test_status_reports_not_configured(client_without_key: FlaskClient) -> None:
    res = client_without_key.get("/api/llm/status")
    assert res.status_code == 200
    assert res.get_json() == {"configured": False, "provider": None}


def test_llm_rejects_missing_tier(client: FlaskClient) -> None:
    res = client.post("/api/llm", json={"systemPrompt": "x", "userContent": "y"})
    assert res.status_code == 400


def test_llm_rejects_unknown_tier_value(client: FlaskClient) -> None:
    res = client.post("/api/llm", json={**VALID_BODY, "tier": "ultra"})
    assert res.status_code == 400


def test_llm_rejects_non_string_content(client: FlaskClient) -> None:
    res = client.post("/api/llm", json={**VALID_BODY, "systemPrompt": 123})
    assert res.status_code == 400


def test_llm_rejects_malformed_body(client: FlaskClient) -> None:
    res = client.post("/api/llm", data="nie-json", content_type="application/json")
    assert res.status_code == 400


@pytest.mark.parametrize("temperature", ["0.5", True, -1, 3])
def test_llm_rejects_bad_temperature(client: FlaskClient, temperature: Any) -> None:
    res = client.post("/api/llm", json={**VALID_BODY, "temperature": temperature})
    assert res.status_code == 400


@pytest.mark.parametrize("max_tokens", ["500", 0, 2.5, 100_000])
def test_llm_rejects_bad_max_tokens(client: FlaskClient, max_tokens: Any) -> None:
    res = client.post("/api/llm", json={**VALID_BODY, "maxTokens": max_tokens})
    assert res.status_code == 400


def test_llm_rejects_oversized_body(client: FlaskClient) -> None:
    huge = "x" * (config.MAX_CONTENT_LENGTH + 1)
    res = client.post("/api/llm", json={**VALID_BODY, "userContent": huge})
    assert res.status_code == 413


def test_llm_without_key_returns_503(client_without_key: FlaskClient) -> None:
    res = client_without_key.post("/api/llm", json=VALID_BODY)
    assert res.status_code == 503
    assert "klucza API" in res.get_json()["error"]["message"]


def test_timeout_is_clamped_to_safe_range() -> None:
    clamp = llm_service.clamp_timeout
    assert clamp(120) == 120
    assert clamp(5) == config.MIN_TIMEOUT_SEC
    assert clamp(10_000) == config.MAX_TIMEOUT_SEC
    for bad in (None, "120", True, float("nan")):
        assert clamp(bad) == config.DEFAULT_TIMEOUT_SEC


def test_timeout_from_payload_reaches_upstream(
    client: FlaskClient, upstream_calls: list[dict[str, Any]]
) -> None:
    body = {**VALID_BODY, "tier": "reasoning", "timeoutSec": 120}
    res = client.post("/api/llm", json=body)
    assert res.status_code == 200
    assert upstream_calls[0]["timeout"] == 120


def test_valid_request_uses_defaults(
    client: FlaskClient, upstream_calls: list[dict[str, Any]]
) -> None:
    res = client.post("/api/llm", json=VALID_BODY)
    assert res.status_code == 200
    sent = upstream_calls[0]["json"]
    assert sent["temperature"] == config.DEFAULT_TEMPERATURE
    assert sent["max_tokens"] == config.DEFAULT_MAX_TOKENS
    assert sent["model"] == config.MODELS["openrouter"]["fast"]


def test_missing_model_falls_back_to_next(
    client: FlaskClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    models: list[str] = []

    def fake_post(url: str, **kwargs: Any) -> FakeResponse:
        models.append(kwargs["json"]["model"])
        return FakeResponse(404 if len(models) == 1 else 200)

    monkeypatch.setattr(requests, "post", fake_post)
    res = client.post("/api/llm", json={**VALID_BODY, "tier": "reasoning"})
    assert res.status_code == 200
    primary = config.MODELS["openrouter"]["reasoning"]
    assert models == [primary, config.MODEL_FALLBACKS[primary][0]]


def test_model_fallback_keys_match_known_models() -> None:
    # Literówka w kluczu wyłączyłaby zapasowe modele bez żadnego błędu.
    known_models = {m for tiers in config.MODELS.values() for m in tiers.values()}
    for key in config.MODEL_FALLBACKS:
        assert key in known_models
    for fallback_chain in config.MODEL_FALLBACKS.values():
        assert isinstance(fallback_chain, list) and len(fallback_chain) > 0
