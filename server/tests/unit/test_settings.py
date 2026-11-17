"""Testy jednostkowe: ustawienia, limity i modele zapasowe bez Flaska."""

import pytest

import config
import llm_service
from config import Settings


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


def test_timeout_is_clamped_to_safe_range() -> None:
    clamp = llm_service.clamp_timeout
    assert clamp(120) == 120
    assert clamp(5) == config.MIN_TIMEOUT_SEC
    assert clamp(10_000) == config.MAX_TIMEOUT_SEC
    for bad in (None, "120", True, float("nan")):
        assert clamp(bad) == config.DEFAULT_TIMEOUT_SEC


def test_model_fallback_keys_match_known_models() -> None:
    # Literówka w kluczu wyłączyłaby zapasowe modele bez żadnego błędu.
    known_models = {m for tiers in config.MODELS.values() for m in tiers.values()}
    for key in config.MODEL_FALLBACKS:
        assert key in known_models
    for fallback_chain in config.MODEL_FALLBACKS.values():
        assert isinstance(fallback_chain, list) and len(fallback_chain) > 0
