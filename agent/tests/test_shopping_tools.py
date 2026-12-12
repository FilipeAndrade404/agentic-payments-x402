import asyncio
import json

import pytest

from shopping_tools import shopping_tools
from tests.conftest import TASK, FakeLambda
from wallet_client import WalletClient


@pytest.fixture
def tools(wallet: WalletClient) -> dict:
    return {t.tool_name: t for t in shopping_tools(wallet)}


def test_exposes_two_free_and_three_paid_tools(tools: dict) -> None:
    assert sorted(tools) == [
        "comprar_cotacao_frete",
        "comprar_cupons_divulgados",
        "comprar_melhor_cupom",
        "ver_ofertas",
        "ver_vitrine",
    ]


def test_no_tool_lets_the_model_choose_task_path_price_ceiling_or_recipient(tools: dict) -> None:
    schemas = json.dumps([t.tool_spec["inputSchema"] for t in tools.values()]).lower()
    for forbidden in ("taskid", '"path"', "teto", "ceiling", "amount", "payto", "valor"):
        assert forbidden not in schemas


def test_each_tool_calls_its_fixed_seller_route(fake_lambda: FakeLambda, tools: dict) -> None:
    item = {"produtoId": "fone-bluetooth", "quantidade": 1}
    asyncio.run(tools["ver_ofertas"]())
    asyncio.run(tools["ver_vitrine"]())
    asyncio.run(tools["comprar_cupons_divulgados"]())
    asyncio.run(tools["comprar_melhor_cupom"](loja="B", carrinho=[item], primeira_compra=True))
    asyncio.run(
        tools["comprar_cotacao_frete"](cep="01001-000", ofertas=[{"loja": "A", "itens": [item]}])
    )
    assert fake_lambda.requests == [
        {"taskId": TASK, "path": "/ofertas", "method": "GET"},
        {"taskId": TASK, "path": "/produtos", "method": "GET"},
        {"taskId": TASK, "path": "/agregador/cupons", "method": "GET"},
        {
            "taskId": TASK,
            "path": "/loja/cupons/aplicaveis",
            "method": "POST",
            "body": {"loja": "B", "carrinho": [item], "perfil": {"primeiraCompra": True}},
        },
        {
            "taskId": TASK,
            "path": "/entregas/cotacoes",
            "method": "POST",
            "body": {"cep": "01001-000", "ofertas": [{"loja": "A", "itens": [item]}]},
        },
    ]
