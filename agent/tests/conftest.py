import io
import json
from typing import Any

import pytest

from wallet_client import WalletClient

TASK = "task-0001"
TX = "0x" + "07" * 32


class FakeLambda:
    """Records wallet requests and answers from a script keyed by path."""

    def __init__(self, answers: dict[str, Any] | None = None) -> None:
        self.answers = answers or {}
        self.requests: list[dict[str, Any]] = []

    def invoke(self, **kwargs: Any) -> dict[str, Any]:
        request = json.loads(kwargs["Payload"])
        self.requests.append(request)
        answer = self.answers.get(request["path"], {"status": "free", "data": {}, "spent": "0"})
        if isinstance(answer, Exception):
            raise answer
        if answer == "function_error":
            return {"StatusCode": 200, "FunctionError": "Unhandled", "Payload": io.BytesIO(b"{}")}
        return {"StatusCode": 200, "Payload": io.BytesIO(json.dumps(answer).encode())}


def paid(spent: str, available: int, data: object = None) -> dict[str, Any]:
    return {
        "status": "paid",
        "httpStatus": 200,
        "data": data or {"ok": True},
        "spent": spent,
        "transaction": TX,
        "balance": {"ceiling": 50000, "confirmed": 0, "reserved": 0, "available": available},
    }


def blocked(reason: str, available: int) -> dict[str, Any]:
    return {
        "status": "blocked",
        "reason": reason,
        "message": "saldo insuficiente",
        "spent": "0",
        "balance": {"ceiling": 30000, "confirmed": 30000, "reserved": 0, "available": available},
    }


@pytest.fixture
def fake_lambda() -> FakeLambda:
    return FakeLambda()


@pytest.fixture
def wallet(fake_lambda: FakeLambda) -> WalletClient:
    return WalletClient(fake_lambda, "payment-function", TASK)
