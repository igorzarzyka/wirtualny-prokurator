"""Backend Flask — jedyne miejsce, gdzie żyje klucz API do OpenRouter/Groq.

Port logiki z wcześniejszego serwera proxy pisanego jako plugin Vite
(TypeScript) — kontrakt /api/llm (kształt requestu/odpowiedzi/błędów) jest
identyczny, więc frontend (src/agents/llmClient.ts) nie wymaga żadnych zmian.
"""

import os
from pathlib import Path

import requests
from dotenv import load_dotenv
from flask import Flask, jsonify, request, send_from_directory

load_dotenv()

OPENROUTER_KEY = os.environ.get("OPENROUTER_API_KEY")
GROQ_KEY = os.environ.get("GROQ_API_KEY")

PROVIDER = "openrouter" if OPENROUTER_KEY else ("groq" if GROQ_KEY else None)
API_KEY = OPENROUTER_KEY if PROVIDER == "openrouter" else GROQ_KEY

ENDPOINTS = {
    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
    "groq": "https://api.groq.com/openai/v1/chat/completions",
}

MODELS = {
    "openrouter": {
        "reasoning": "meta-llama/llama-3.3-70b-instruct",
        "fast": "meta-llama/llama-3.1-8b-instruct",
    },
    "groq": {
        "reasoning": "llama-3.3-70b-versatile",
        "fast": "llama-3.1-8b-instant",
    },
}

# Gdy model 70B jest niedostępny (400/404), schodzimy na starsze/mniejsze
# warianty Llamy.
MODEL_FALLBACKS = {
    "meta-llama/llama-3.3-70b-instruct": [
        "meta-llama/llama-3.1-70b-instruct",
        "meta-llama/llama-3.1-8b-instruct",
    ],
    "llama-3.3-70b-versatile": ["llama-3.1-8b-instant"],
}

# Zbudowany frontend (po `npm run build`) — Flask serwuje go w trybie
# produkcyjnym, jeden proces obsługuje wtedy statyczne pliki i API na tym
# samym porcie.
DIST_DIR = Path(__file__).resolve().parent.parent / "dist"

app = Flask(__name__, static_folder=str(DIST_DIR), static_url_path="")


# Czas oczekiwania na dostawcę. Klient deklaruje go per wywołanie (werdykt
# potrzebuje dłużej niż zwykłe pytanie), serwer przycina do bezpiecznego
# zakresu — wartość spoza niego albo nie-liczba daje domyślne 60 s.
DEFAULT_TIMEOUT_SEC = 60
MIN_TIMEOUT_SEC = 10
MAX_TIMEOUT_SEC = 150


def clamp_timeout(value) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return DEFAULT_TIMEOUT_SEC
    if value != value:  # NaN
        return DEFAULT_TIMEOUT_SEC
    return float(min(max(value, MIN_TIMEOUT_SEC), MAX_TIMEOUT_SEC))


def call_upstream(
    tier: str,
    system_prompt: str,
    user_content: str,
    temperature: float,
    max_tokens: int,
    timeout_sec: float = DEFAULT_TIMEOUT_SEC,
):
    """Woła prawdziwy endpoint dostawcy z kluczem po stronie serwera, z
    fallbackiem modeli na 400/404 — dokładnie ta sama logika co dawniej
    w server/llmProxyPlugin.ts."""
    model = MODELS[PROVIDER][tier]
    fallback_chain = MODEL_FALLBACKS.get(model, [])
    fallback_idx = -1

    headers = {
        "Authorization": f"Bearer {API_KEY}",
        "Content-Type": "application/json",
    }
    if PROVIDER == "openrouter":
        headers["HTTP-Referer"] = "http://localhost"
        headers["X-Title"] = "Wirtualny Prokurator"

    while True:
        response = requests.post(
            ENDPOINTS[PROVIDER],
            headers=headers,
            json={
                "model": model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_content},
                ],
                "temperature": temperature,
                "max_tokens": max_tokens,
                "stop": [
                    "<|eot_id|>",
                    "<|start_header_id|>",
                    "<|end_header_id|>",
                ],
            },
            timeout=timeout_sec,
        )
        is_model_not_found = response.status_code in (400, 404)
        if is_model_not_found and fallback_idx + 1 < len(fallback_chain):
            fallback_idx += 1
            model = fallback_chain[fallback_idx]
            continue
        return response


@app.route("/api/llm/status", methods=["GET"])
def llm_status():
    return jsonify({"configured": PROVIDER is not None, "provider": PROVIDER})


NO_KEY_MESSAGE = (
    "Brak klucza API — ustaw OPENROUTER_API_KEY lub GROQ_API_KEY w .env "
    "i zrestartuj serwer."
)
BAD_BODY_MESSAGE = "Nieprawidłowe body żądania."
BAD_PARAMS_MESSAGE = (
    "Nieprawidłowe parametry żądania (tier/systemPrompt/userContent)."
)


@app.route("/api/llm", methods=["POST"])
def llm_proxy():
    if PROVIDER is None or API_KEY is None:
        return jsonify({"error": {"message": NO_KEY_MESSAGE}}), 503

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"error": {"message": BAD_BODY_MESSAGE}}), 400

    tier = payload.get("tier")
    system_prompt = payload.get("systemPrompt")
    user_content = payload.get("userContent")
    temperature = payload.get("temperature", 0.5)
    max_tokens = payload.get("maxTokens", 500)
    timeout_sec = clamp_timeout(payload.get("timeoutSec", DEFAULT_TIMEOUT_SEC))

    valid_tier = tier in ("reasoning", "fast")
    valid_prompt = isinstance(system_prompt, str)
    valid_content = isinstance(user_content, str)
    if not (valid_tier and valid_prompt and valid_content):
        return jsonify({"error": {"message": BAD_PARAMS_MESSAGE}}), 400

    try:
        upstream = call_upstream(
            tier,
            system_prompt,
            user_content,
            temperature,
            max_tokens,
            timeout_sec,
        )
    except requests.RequestException as e:
        return jsonify({"error": {"message": str(e)}}), 502

    response = app.response_class(
        upstream.content,
        status=upstream.status_code,
        mimetype="application/json",
    )
    retry_after = upstream.headers.get("retry-after")
    if retry_after:
        response.headers["retry-after"] = retry_after
    return response


@app.route("/")
def serve_index():
    """Serwuje zbudowany frontend (dist/index.html) — tylko sensowne po
    `npm run build`; w trybie dev frontend serwuje Vite, a to Vite
    przekazuje /api/* tutaj (patrz vite.config.ts). Pliki statyczne
    (dist/assets/...) obsługuje wbudowany routing Flaska (static_folder
    powyżej) — appka nie ma routingu po stronie klienta (brak
    react-router), więc nie potrzeba tu fallbacku "nieznana ścieżka →
    index.html", jak w typowym SPA z własnym routerem."""
    return send_from_directory(str(DIST_DIR), "index.html")


if __name__ == "__main__":
    app.run(port=5000, debug=True)
