import asyncio
import threading
import time
from typing import Any

import pytest
from botocore.exceptions import ClientError

from tests.conftest import TASK, TX, FakeLambda, blocked, paid
from wallet_client import WalletClient, format_usdc, to_micro


def run(coro):
    return asyncio.run(coro)


def test_sends_only_task_path_method_and_body(
    fake_lambda: FakeLambda, wallet: WalletClient
) -> None:
    run(wallet.call("/loja/cupons/aplicaveis", "POST", {"loja": "B"}))
    run(wallet.call("/ofertas", "GET"))
    assert fake_lambda.requests == [
        {
            "taskId": TASK,
            "path": "/loja/cupons/aplicaveis",
            "method": "POST",
            "body": {"loja": "B"},
        },
        {"taskId": TASK, "path": "/ofertas", "method": "GET"},
    ]


def test_counts_paid_and_pending_purchases_but_not_free_or_blocked() -> None:
    fake = FakeLambda(
        {
            "/agregador/cupons": paid("0.01", 40000),
            "/loja/cupons/aplicaveis": {"status": "pending", "spent": "0.03", "message": "x"},
            "/entregas/cotacoes": blocked("insufficient_budget", 0),
        }
    )
    wallet = WalletClient(fake, "fn", TASK)
    for path in ("/ofertas", "/agregador/cupons", "/loja/cupons/aplicaveis", "/entregas/cotacoes"):
        run(wallet.call(path, "GET"))
    assert wallet.spent_micro == 40000
    assert [(p.path, p.status, p.spent_micro) for p in wallet.purchases] == [
        ("/agregador/cupons", "paid", 10000),
        ("/loja/cupons/aplicaveis", "pending", 30000),
        ("/entregas/cotacoes", "blocked", 0),
    ]


def test_shows_the_model_data_cost_and_balance_without_internal_fields() -> None:
    wallet = WalletClient(
        FakeLambda({"/agregador/cupons": paid("0.01", 40000, {"cupons": []})}), "fn", TASK
    )
    summary = run(wallet.call("/agregador/cupons", "GET"))
    assert summary == {
        "status": "paid",
        "httpStatus": 200,
        "data": {"cupons": []},
        "spent": "0.01",
        "saldoDisponivelUsdc": "0.04",
    }


def test_keeps_the_settlement_hash_of_a_paid_purchase_for_the_report_only() -> None:
    fake = FakeLambda(
        {
            "/agregador/cupons": paid("0.01", 40000),
            "/loja/cupons/aplicaveis": {**paid("0.03", 10000), "transaction": "not-a-hash"},
            "/entregas/cotacoes": {**blocked("insufficient_budget", 0), "transaction": TX},
        }
    )
    wallet = WalletClient(fake, "fn", TASK)
    summary = run(wallet.call("/agregador/cupons", "GET"))
    run(wallet.call("/loja/cupons/aplicaveis", "POST", {"loja": "B"}))
    run(wallet.call("/entregas/cotacoes", "POST", {"cep": "01001000"}))
    assert "transaction" not in summary
    assert [p.transaction for p in wallet.purchases] == [TX, "", ""]


def test_a_blocked_purchase_reaches_the_model_with_its_reason() -> None:
    wallet = WalletClient(
        FakeLambda({"/entregas/cotacoes": blocked("insufficient_budget", 0)}), "fn", TASK
    )
    summary = run(wallet.call("/entregas/cotacoes", "POST", {"cep": "01001000"}))
    assert summary["status"] == "blocked"
    assert summary["reason"] == "insufficient_budget"
    assert summary["saldoDisponivelUsdc"] == "0"


@pytest.mark.parametrize(
    "failure",
    [
        ClientError({"Error": {"Code": "TooManyRequestsException"}}, "Invoke"),
        "function_error",
        OSError("reset"),
    ],
)
def test_a_failed_wallet_call_is_reported_as_uncertain(failure: object) -> None:
    wallet = WalletClient(FakeLambda({"/agregador/cupons": failure}), "fn", TASK)
    summary = run(wallet.call("/agregador/cupons", "GET"))
    assert summary["status"] == "erro"
    assert "Não repita" in summary["mensagem"]
    assert wallet.spent_micro == 0


def test_a_wallet_answer_that_is_not_an_object_is_an_error() -> None:
    wallet = WalletClient(FakeLambda({"/ofertas": ["not", "a", "dict"]}), "fn", TASK)
    assert run(wallet.call("/ofertas", "GET"))["status"] == "erro"


@pytest.mark.parametrize(
    ("amount", "micro"),
    [("0.03", 30000), ("0", 0), ("1", 1_000_000), ("-1", 0), ("abc", 0), (None, 0), ("NaN", 0)],
)
def test_to_micro(amount: object, micro: int) -> None:
    assert to_micro(amount) == micro


@pytest.mark.parametrize(
    ("micro", "text"), [(0, "0"), (30000, "0.03"), (50000, "0.05"), (1_234_500, "1.2345")]
)
def test_format_usdc(micro: int, text: str) -> None:
    assert format_usdc(micro) == text


class SlowLambda(FakeLambda):
    """Takes a moment per call and records how many calls overlapped."""

    def __init__(self) -> None:
        super().__init__({"/loja/cupons/aplicaveis": paid("0.03", 20000)})
        self.active = 0
        self.max_active = 0
        self.guard = threading.Lock()

    def invoke(self, **kwargs: Any) -> dict[str, Any]:
        with self.guard:
            self.active += 1
            self.max_active = max(self.max_active, self.active)
        time.sleep(0.05)
        try:
            return super().invoke(**kwargs)
        finally:
            with self.guard:
                self.active -= 1


def test_wallet_calls_of_one_task_never_overlap() -> None:
    # Three purchases asked at once still reach the wallet one after the other, so each one sees
    # the balance left by the previous and no two settlements run in parallel.
    fake = SlowLambda()
    wallet = WalletClient(fake, "fn", TASK)

    async def three_at_once() -> list[dict]:
        return await asyncio.gather(
            *(wallet.call("/loja/cupons/aplicaveis", "POST", {"loja": s}) for s in "ABC")
        )

    results = run(three_at_once())
    assert fake.max_active == 1
    assert len(fake.requests) == 3
    assert all(result["status"] == "paid" for result in results)
