import asyncio
import json
from pathlib import Path

import pytest

from shopping_tools import shopping_tools
from tests.conftest import TASK, FakeLambda, paid
from wallet_client import WalletClient


@pytest.fixture
def tools(wallet: WalletClient) -> dict:
    return {t.tool_name: t for t in shopping_tools(wallet)}


def test_exposes_two_free_three_paid_and_one_local_tool(tools: dict) -> None:
    assert sorted(tools) == [
        "comparar_lojas",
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


def test_comparar_lojas_reads_the_shelf_and_learns_from_every_purchase(
    fake_lambda: FakeLambda, tools: dict
) -> None:
    fixture = json.loads((Path(__file__).parent / "fixtures" / "seller_catalog.json").read_text())
    fake_lambda.answers = {
        "/produtos": {
            "status": "free",
            "httpStatus": 200,
            "data": fixture["vitrine"],
            "spent": "0",
        },
        "/agregador/cupons": paid("0.01", 40000, fixture["cupons"]),
    }
    item = {"produtoId": "fone-bluetooth", "quantidade": 1}
    args = {
        "carrinho": [item],
        "retirada": True,
        "cep": "01001-000",
        "primeira_compra_na_loja": "B",
    }

    first = asyncio.run(tools["comparar_lojas"](**args))
    assert first["proximaConsulta"]["ferramenta"] == "comprar_cupons_divulgados"
    asyncio.run(tools["comprar_cupons_divulgados"]())
    second = asyncio.run(tools["comparar_lojas"](**args))
    assert second["proximaConsulta"] is None
    assert second["decisao"] == {"lojaEscolhida": "B", "total": "R$ 180,00", "certa": True}
    # The shelf was read once, by the tool itself; nothing else was bought.
    assert [r["path"] for r in fake_lambda.requests] == ["/produtos", "/agregador/cupons"]


def test_the_tool_descriptions_steer_away_from_the_redundant_store_coupon(tools: dict) -> None:
    # The model reads these descriptions when it picks a tool; in the V4 run it bought the
    # store's coupon (0.03) after the public list (0.01) had already answered it.
    assert "Só use se o cliente pedir" in tools["comprar_melhor_cupom"].tool_spec["description"]
    assert "com o desconto" in tools["comprar_cupons_divulgados"].tool_spec["description"]
