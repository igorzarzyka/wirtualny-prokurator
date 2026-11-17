"""Atrapa odpowiedzi dostawcy modelu."""


class FakeResponse:
    def __init__(self, status_code: int = 200) -> None:
        self.status_code = status_code
        self.content = b'{"choices": []}'
        self.headers: dict[str, str] = {}
