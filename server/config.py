"""Stałe serwera i ustawienia czytane ze zmiennych środowiskowych."""

import os
from dataclasses import dataclass
from pathlib import Path

APP_TITLE = "Wirtualny Prokurator"
DIST_DIR = Path(__file__).resolve().parent.parent / "dist"
SERVER_PORT = 5000

ENDPOINTS: dict[str, str] = {
    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
    "groq": "https://api.groq.com/openai/v1/chat/completions",
}

MODELS: dict[str, dict[str, str]] = {
    "openrouter": {
        "reasoning": "meta-llama/llama-3.3-70b-instruct",
        "fast": "meta-llama/llama-3.1-8b-instruct",
    },
    "groq": {
        "reasoning": "llama-3.3-70b-versatile",
        "fast": "llama-3.1-8b-instant",
    },
}

# Gdy model jest niedostępny (400/404), próbujemy kolejnych wariantów Llamy.
MODEL_FALLBACKS: dict[str, list[str]] = {
    "meta-llama/llama-3.3-70b-instruct": [
        "meta-llama/llama-3.1-70b-instruct",
        "meta-llama/llama-3.1-8b-instruct",
    ],
    "llama-3.3-70b-versatile": ["llama-3.1-8b-instant"],
}

TIERS = ("reasoning", "fast")
STOP_TOKENS = ["<|eot_id|>", "<|start_header_id|>", "<|end_header_id|>"]

DEFAULT_TIMEOUT_SEC = 60
MIN_TIMEOUT_SEC = 10
MAX_TIMEOUT_SEC = 150

DEFAULT_TEMPERATURE = 0.5
MIN_TEMPERATURE = 0.0
MAX_TEMPERATURE = 2.0
DEFAULT_MAX_TOKENS = 500
MAX_MAX_TOKENS = 8192

# Górna granica rozmiaru żądania chroni serwer przed zalaniem dużymi danymi.
MAX_CONTENT_LENGTH = 2 * 1024 * 1024

NO_KEY_MESSAGE = (
    "Brak klucza API — ustaw OPENROUTER_API_KEY lub GROQ_API_KEY w .env "
    "i zrestartuj serwer."
)
BAD_BODY_MESSAGE = "Nieprawidłowe body żądania."
BAD_PARAMS_MESSAGE = "Nieprawidłowe parametry żądania (tier/systemPrompt/userContent)."
BAD_SAMPLING_MESSAGE = "Nieprawidłowe parametry żądania (temperature/maxTokens)."


@dataclass(frozen=True)
class Settings:
    provider: str | None
    api_key: str | None
    debug: bool = False

    @property
    def configured(self) -> bool:
        return self.provider is not None and self.api_key is not None

    @classmethod
    def from_env(cls) -> "Settings":
        openrouter_key = os.environ.get("OPENROUTER_API_KEY")
        groq_key = os.environ.get("GROQ_API_KEY")
        debug = os.environ.get("FLASK_DEBUG", "0") == "1"
        if openrouter_key:
            return cls("openrouter", openrouter_key, debug)
        if groq_key:
            return cls("groq", groq_key, debug)
        return cls(None, None, debug)
