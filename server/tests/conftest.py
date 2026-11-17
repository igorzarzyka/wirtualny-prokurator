"""Wspólne fixture testów backendu: aplikacja testowa i klient."""

from typing import Any

import pytest
import requests
from flask.testing import FlaskClient

from app import create_app
from config import Settings
from tests.fakes import FakeResponse

CONFIGURED = Settings(provider="openrouter", api_key="test-key-123")
NOT_CONFIGURED = Settings(provider=None, api_key=None)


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
