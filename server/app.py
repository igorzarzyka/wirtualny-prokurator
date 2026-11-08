"""Backend Flask: proxy do dostawcy modelu z kluczem API po stronie serwera."""

from dotenv import load_dotenv
from flask import Flask

from config import DIST_DIR, MAX_CONTENT_LENGTH, SERVER_PORT, Settings
from routes import api, frontend


def create_app(settings: Settings | None = None) -> Flask:
    if settings is None:
        load_dotenv()
        settings = Settings.from_env()

    flask_app = Flask(__name__, static_folder=str(DIST_DIR), static_url_path="")
    flask_app.config.update(SETTINGS=settings, MAX_CONTENT_LENGTH=MAX_CONTENT_LENGTH)
    flask_app.register_blueprint(api)
    flask_app.register_blueprint(frontend)
    return flask_app


def main() -> None:
    flask_app = create_app()
    flask_app.run(port=SERVER_PORT, debug=flask_app.config["SETTINGS"].debug)


if __name__ == "__main__":
    main()
