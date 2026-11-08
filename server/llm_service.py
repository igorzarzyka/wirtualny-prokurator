"""Walidacja parametrów i wywołanie dostawcy modelu."""

import math
from dataclasses import dataclass
from typing import Any

import requests

from config import (
    APP_TITLE,
    DEFAULT_MAX_TOKENS,
    DEFAULT_TEMPERATURE,
    DEFAULT_TIMEOUT_SEC,
    ENDPOINTS,
    MAX_MAX_TOKENS,
    MAX_TEMPERATURE,
    MAX_TIMEOUT_SEC,
    MIN_TEMPERATURE,
    MIN_TIMEOUT_SEC,
    MODEL_FALLBACKS,
    MODELS,
    STOP_TOKENS,
    TIERS,
    Settings,
)

MODEL_NOT_FOUND_STATUSES = (400, 404)


@dataclass(frozen=True)
class LlmRequest:
    tier: str
    system_prompt: str
    user_content: str
    temperature: float
    max_tokens: int
    timeout_sec: float


class InvalidRequestError(ValueError):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def clamp_timeout(value: Any) -> float:
    if not is_number(value) or math.isnan(value):
        return DEFAULT_TIMEOUT_SEC
    return float(min(max(value, MIN_TIMEOUT_SEC), MAX_TIMEOUT_SEC))


def is_valid_temperature(value: Any) -> bool:
    return is_number(value) and MIN_TEMPERATURE <= value <= MAX_TEMPERATURE


def is_valid_max_tokens(value: Any) -> bool:
    is_integer = isinstance(value, int) and not isinstance(value, bool)
    return is_integer and 1 <= value <= MAX_MAX_TOKENS


def parse_llm_request(payload: dict[str, Any]) -> LlmRequest:
    tier = payload.get("tier")
    system_prompt = payload.get("systemPrompt")
    user_content = payload.get("userContent")
    if tier not in TIERS:
        raise InvalidRequestError("params")
    if not isinstance(system_prompt, str) or not isinstance(user_content, str):
        raise InvalidRequestError("params")

    temperature = payload.get("temperature", DEFAULT_TEMPERATURE)
    max_tokens = payload.get("maxTokens", DEFAULT_MAX_TOKENS)
    if not is_valid_temperature(temperature) or not is_valid_max_tokens(max_tokens):
        raise InvalidRequestError("sampling")

    return LlmRequest(
        tier=str(tier),
        system_prompt=system_prompt,
        user_content=user_content,
        temperature=float(temperature),
        max_tokens=int(max_tokens),
        timeout_sec=clamp_timeout(payload.get("timeoutSec", DEFAULT_TIMEOUT_SEC)),
    )


def build_headers(settings: Settings) -> dict[str, str]:
    headers = {
        "Authorization": f"Bearer {settings.api_key}",
        "Content-Type": "application/json",
    }
    if settings.provider == "openrouter":
        headers["HTTP-Referer"] = "http://localhost"
        headers["X-Title"] = APP_TITLE
    return headers


def build_body(model: str, llm_request: LlmRequest) -> dict[str, Any]:
    return {
        "model": model,
        "messages": [
            {"role": "system", "content": llm_request.system_prompt},
            {"role": "user", "content": llm_request.user_content},
        ],
        "temperature": llm_request.temperature,
        "max_tokens": llm_request.max_tokens,
        "stop": STOP_TOKENS,
    }


def candidate_models(provider: str, tier: str) -> list[str]:
    primary = MODELS[provider][tier]
    return [primary, *MODEL_FALLBACKS.get(primary, [])]


def call_upstream(settings: Settings, llm_request: LlmRequest) -> requests.Response:
    if settings.provider is None:
        raise ValueError("Dostawca modelu nie jest skonfigurowany.")
    endpoint = ENDPOINTS[settings.provider]
    headers = build_headers(settings)

    def post(model: str) -> requests.Response:
        return requests.post(
            endpoint,
            headers=headers,
            json=build_body(model, llm_request),
            timeout=llm_request.timeout_sec,
        )

    # Przy 400/404 model bywa niedostępny, więc próbujemy następnego z listy.
    *first_models, last_model = candidate_models(settings.provider, llm_request.tier)
    for model in first_models:
        response = post(model)
        if response.status_code not in MODEL_NOT_FOUND_STATUSES:
            return response
    return post(last_model)
