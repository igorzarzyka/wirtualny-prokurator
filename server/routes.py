"""Endpointy API i serwowanie zbudowanego frontendu."""

import requests
from flask import (
    Blueprint,
    Response,
    current_app,
    jsonify,
    request,
    send_from_directory,
)

from config import (
    BAD_BODY_MESSAGE,
    BAD_PARAMS_MESSAGE,
    BAD_SAMPLING_MESSAGE,
    DIST_DIR,
    NO_KEY_MESSAGE,
    Settings,
)
from llm_service import InvalidRequestError, call_upstream, parse_llm_request

api = Blueprint("api", __name__, url_prefix="/api")
frontend = Blueprint("frontend", __name__)

INVALID_REQUEST_MESSAGES = {
    "params": BAD_PARAMS_MESSAGE,
    "sampling": BAD_SAMPLING_MESSAGE,
}


def current_settings() -> Settings:
    settings: Settings = current_app.config["SETTINGS"]
    return settings


def error_response(message: str, status: int) -> tuple[Response, int]:
    return jsonify({"error": {"message": message}}), status


@api.get("/llm/status")
def llm_status() -> Response:
    settings = current_settings()
    return jsonify({"configured": settings.configured, "provider": settings.provider})


@api.post("/llm")
def llm_proxy() -> Response | tuple[Response, int]:
    settings = current_settings()
    if not settings.configured:
        return error_response(NO_KEY_MESSAGE, 503)

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return error_response(BAD_BODY_MESSAGE, 400)

    try:
        llm_request = parse_llm_request(payload)
    except InvalidRequestError as error:
        return error_response(INVALID_REQUEST_MESSAGES[error.reason], 400)

    try:
        upstream = call_upstream(settings, llm_request)
    except requests.RequestException as error:
        return error_response(str(error), 502)

    response = current_app.response_class(
        upstream.content,
        status=upstream.status_code,
        mimetype="application/json",
    )
    retry_after = upstream.headers.get("retry-after")
    if retry_after:
        response.headers["retry-after"] = retry_after
    return response


@frontend.get("/")
def serve_index() -> Response:
    # W trybie dev frontend serwuje Vite, a tu trafia tylko /api/*.
    return send_from_directory(str(DIST_DIR), "index.html")
