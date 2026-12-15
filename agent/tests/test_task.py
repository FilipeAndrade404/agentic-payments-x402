import asyncio

import pytest

from shopping_tools import shopping_tools
from task import parse_payload, run_task
from tests.conftest import TASK, TX, FakeLambda, blocked, paid
from wallet_client import WalletClient

QUESTION = "Onde este fone sai mais barato com entrega? É minha primeira compra na loja B."
ITEM = {"produtoId": "fone-bluetooth", "quantidade": 1}


def scripted_agent(*calls: str):
    """An agent stand-in that calls the given tools in order, like the model would."""

    def factory(wallet: WalletClient):
        tools = {t.tool_name: t for t in shopping_tools(wallet)}
        arguments = {
            "comprar_melhor_cupom": {"loja": "B", "carrinho": [ITEM], "primeira_compra": True},
            "comprar_cotacao_frete": {
                "cep": "01001000",
                "ofertas": [{"loja": "B", "itens": [ITEM]}],
            },
        }

        async def answer(_question: str) -> str:
            for name in calls:
                await tools[name](**arguments.get(name, {}))
            return "Loja A: R$ 200,00 com frete grátis."

        return answer

    return factory


def run(payload: object, fake: FakeLambda, agent) -> dict:
    return asyncio.run(run_task(payload, lambda task_id: WalletClient(fake, "fn", task_id), agent))


def test_compra_util_reports_the_answer_and_the_total_spent() -> None:
    fake = FakeLambda(
        {"/loja/cupons/aplicaveis": paid("0.03", 20000), "/entregas/cotacoes": paid("0.02", 0)}
    )
    agent = scripted_agent(
        "ver_ofertas", "ver_vitrine", "comprar_melhor_cupom", "comprar_cotacao_frete"
    )
    result = run({"taskId": TASK, "pergunta": QUESTION}, fake, agent)
    assert result == {
        "status": "CONCLUIDA",
        "resposta": "Loja A: R$ 200,00 com frete grátis.",
        "gastoUsdc": "0.05",
        "compras": [
            {
                "rota": "/loja/cupons/aplicaveis",
                "status": "paid",
                "gastoUsdc": "0.03",
                "transacao": TX,
            },
            {"rota": "/entregas/cotacoes", "status": "paid", "gastoUsdc": "0.02", "transacao": TX},
        ],
    }


def test_teto_insuficiente_the_blocked_purchase_costs_nothing() -> None:
    fake = FakeLambda(
        {
            "/loja/cupons/aplicaveis": paid("0.03", 0),
            "/entregas/cotacoes": blocked("insufficient_budget", 0),
        }
    )
    result = run(
        {"taskId": TASK, "pergunta": QUESTION},
        fake,
        scripted_agent("comprar_melhor_cupom", "comprar_cotacao_frete"),
    )
    assert result["gastoUsdc"] == "0.03"
    assert result["compras"][1] == {
        "rota": "/entregas/cotacoes",
        "status": "blocked",
        "gastoUsdc": "0",
    }


def test_dados_gratuitos_spends_zero() -> None:
    fake = FakeLambda()
    result = run(
        {"taskId": TASK, "pergunta": "Qual o preço do mouse na loja C?"},
        fake,
        scripted_agent("ver_vitrine"),
    )
    assert result["status"] == "CONCLUIDA"
    assert result["gastoUsdc"] == "0"
    assert result["compras"] == []


def test_every_wallet_call_carries_the_task_id_from_the_backend() -> None:
    fake = FakeLambda()
    run(
        {"taskId": "task-from-backend", "pergunta": QUESTION},
        fake,
        scripted_agent("ver_ofertas", "comprar_melhor_cupom"),
    )
    assert {request["taskId"] for request in fake.requests} == {"task-from-backend"}


def test_an_agent_failure_reports_what_was_already_spent() -> None:
    fake = FakeLambda({"/agregador/cupons": paid("0.01", 40000)})

    def failing(wallet: WalletClient):
        tools = {t.tool_name: t for t in shopping_tools(wallet)}

        async def answer(_question: str) -> str:
            await tools["comprar_cupons_divulgados"]()
            raise RuntimeError("model throttled")

        return answer

    result = run({"taskId": TASK, "pergunta": QUESTION}, fake, failing)
    assert result["status"] == "FALHOU"
    assert result["gastoUsdc"] == "0.01"
    assert "throttled" not in str(result)


@pytest.mark.parametrize(
    "payload",
    [
        None,
        [],
        {"pergunta": QUESTION},
        {"taskId": "TASK#1", "pergunta": QUESTION},
        {"taskId": TASK, "pergunta": "oi"},
        {"taskId": TASK, "pergunta": "x" * 501},
    ],
)
def test_an_invalid_payload_never_reaches_the_wallet(payload: object) -> None:
    fake = FakeLambda()
    result = run(payload, fake, scripted_agent("ver_ofertas"))
    assert result["status"] == "FALHOU"
    assert result["gastoUsdc"] == "0"
    assert fake.requests == []


def test_parse_payload_trims_the_question() -> None:
    assert parse_payload({"taskId": TASK, "pergunta": "  Melhor oferta?  "}) == (
        TASK,
        "Melhor oferta?",
    )
