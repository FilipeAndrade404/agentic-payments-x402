import json
from pathlib import Path
from typing import Any

import pytest

from comparison import Knowledge, brl, compare

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "seller_catalog.json").read_text())
CARTS = {cart["id"]: cart for cart in FIXTURE["carrinhos"]}
PRICES = {
    "comprar_cupons_divulgados": 10_000,
    "comprar_melhor_cupom": 30_000,
    "comprar_cotacao_frete": 20_000,
}


def paid(data: dict) -> dict:
    return {"status": "paid", "data": data}


class Seller:
    """Answers each paid query of one cart from the real catalog (fixture made from seller/src)."""

    def __init__(self, cart: dict) -> None:
        self.cart = cart

    def answer(self, tool: str, args: dict | None) -> tuple[str, dict | None, dict]:
        if tool == "comprar_cupons_divulgados":
            return "/agregador/cupons", None, paid(FIXTURE["cupons"])
        if tool == "comprar_cotacao_frete":
            assert args is not None
            stores = {offer["loja"] for offer in args["ofertas"]}
            quotes = self.cart["cotacoes"]
            data = {**quotes, "cotacoes": [q for q in quotes["cotacoes"] if q["loja"] in stores]}
            return "/entregas/cotacoes", args, paid(data)
        raise AssertionError(tool)


def follow(cart: dict) -> tuple[dict, list[str], int]:
    """What the agent does: compare, buy the suggested query, compare again."""
    knowledge = Knowledge()
    knowledge.learn("/produtos", None, {"status": "free", "data": FIXTURE["vitrine"]})
    seller = Seller(cart)
    bought: list[str] = []
    spent = 0
    while True:
        result = compare(
            knowledge,
            cart["carrinho"],
            cart["cep"],
            cart["retirada"],
            cart["primeiraCompraNaLoja"],
        )
        query = result["proximaConsulta"]
        if query is None:
            return result, bought, spent
        assert len(bought) < 5, "the comparison keeps asking for more"
        path, args, outcome = seller.answer(query["ferramenta"], query.get("argumentos"))
        knowledge.learn(path, args, outcome)
        bought.append(query["ferramenta"])
        spent += PRICES[query["ferramenta"]]


@pytest.mark.parametrize("cart_id", sorted(CARTS))
def test_following_the_comparison_finds_the_cheapest_store_in_every_kpi_cart(cart_id: str) -> None:
    cart = CARTS[cart_id]
    result, bought, spent = follow(cart)
    assert result["decisao"]["lojaEscolhida"] == cart["melhor"]["loja"]
    assert result["decisao"]["total"] == brl(cart["melhor"]["totalCentavos"])
    assert result["decisao"]["certa"] is True
    assert spent <= 30_000
    assert bought.count("comprar_cupons_divulgados") == 1


def test_the_challenge_example_buys_coupons_then_only_the_shipping_that_can_matter() -> None:
    # "Fone, primeira compra na B, com entrega": B becomes R$ 180 with the coupon, so only its
    # shipping is worth a quote (C cannot beat A's R$ 200); R$ 28 of shipping makes A win.
    result, bought, _ = follow(CARTS["c01"])
    assert bought == ["comprar_cupons_divulgados", "comprar_cotacao_frete"]
    stores = {s["loja"]: s for s in result["lojas"]}
    assert stores["B"]["cupom"]["codigo"] == "PRIMEIRACOMPRA20"
    assert stores["B"]["total"] == "R$ 208,00"
    assert stores["C"]["entrega"]["tipo"] == "frete não cotado"
    assert result["decisao"]["lojaEscolhida"] == "A"


def test_says_in_words_what_to_buy_next_and_when_to_stop() -> None:
    knowledge = Knowledge()
    knowledge.learn("/produtos", None, {"status": "free", "data": FIXTURE["vitrine"]})
    cart = CARTS["c02"]
    first = compare(knowledge, cart["carrinho"], cart["cep"], True, "B")
    assert first["instrucao"].startswith("Compre agora comprar_cupons_divulgados")
    knowledge.learn("/agregador/cupons", None, paid(FIXTURE["cupons"]))
    done = compare(knowledge, cart["carrinho"], cart["cep"], True, "B")
    assert done["instrucao"] == "Não compre mais nada: responda com a decisao."


def test_with_pickup_the_shipping_quote_loses_its_use() -> None:
    result, bought, _ = follow(CARTS["c02"])
    assert bought == ["comprar_cupons_divulgados"]
    assert result["decisao"] == {"lojaEscolhida": "B", "total": "R$ 180,00", "certa": True}


def test_quantities_and_coupon_rules_are_applied_by_the_tool() -> None:
    # c10: 2 mice. The model once priced A and B for a single unit; here every store is x2.
    result, _, _ = follow(CARTS["c10"])
    stores = {s["loja"]: s for s in result["lojas"]}
    assert stores["B"]["subtotalCentavos"] == 28000
    assert result["decisao"]["lojaEscolhida"] == "C"
    # c12: COBALTO15 does not need a first purchase.
    result, _, _ = follow(CARTS["c12"])
    assert {s["loja"]: s for s in result["lojas"]}["C"]["cupom"]["codigo"] == "COBALTO15"


def test_two_ceps_spend_exactly_the_default_ceiling() -> None:
    # The "teto insuficiente" scenario: coupons (0.01) + one quote per CEP (0.02 each) = 0.05.
    # With a 0.03 ceiling the second quote no longer fits, and the backend blocks it.
    knowledge = Knowledge()
    knowledge.learn("/produtos", None, {"status": "free", "data": FIXTURE["vitrine"]})
    cart = CARTS["c01"]["carrinho"]
    bought = []
    for cep, quotes in (("01001-000", CARTS["c01"]), ("40020-000", CARTS["c09"])):
        seller = Seller({**quotes, "carrinho": cart})
        while query := compare(knowledge, cart, cep, False, "B")["proximaConsulta"]:
            path, args, outcome = seller.answer(query["ferramenta"], query.get("argumentos"))
            knowledge.learn(path, args, outcome)
            bought.append(query["ferramenta"])
    assert bought == [
        "comprar_cupons_divulgados",
        "comprar_cotacao_frete",
        "comprar_cotacao_frete",
    ]
    assert sum(PRICES[tool] for tool in bought) == 50_000


def test_after_a_blocked_purchase_it_decides_with_what_is_known_and_says_so() -> None:
    # Teto 0: the suggested purchase is tried and the backend blocks it before signing.
    knowledge = Knowledge()
    knowledge.learn("/produtos", None, {"status": "free", "data": FIXTURE["vitrine"]})
    cart = CARTS["c01"]
    first = compare(knowledge, cart["carrinho"], cart["cep"], False, "B")
    assert first["proximaConsulta"]["ferramenta"] == "comprar_cupons_divulgados"
    knowledge.learn(
        "/agregador/cupons", None, {"status": "blocked", "reason": "purchases_disabled"}
    )
    result = compare(knowledge, cart["carrinho"], cart["cep"], False, "B")
    assert result["proximaConsulta"] is None
    assert result["aviso"].startswith("O backend bloqueou")
    # Only A's delivery is known (free shipping): the label-price choice, flagged as uncertain.
    assert result["decisao"]["lojaEscolhida"] == "A"
    assert result["decisao"]["certa"] is False


def test_the_second_cep_quote_is_tried_and_blocked_with_a_003_ceiling() -> None:
    knowledge = Knowledge()
    knowledge.learn("/produtos", None, {"status": "free", "data": FIXTURE["vitrine"]})
    cart = CARTS["c01"]["carrinho"]
    knowledge.learn("/agregador/cupons", None, paid(FIXTURE["cupons"]))
    seller = Seller(CARTS["c01"])
    query = compare(knowledge, cart, "01001-000", False, "B")["proximaConsulta"]
    knowledge.learn(*seller.answer(query["ferramenta"], query["argumentos"]))
    # 0.03 spent: the second CEP still suggests its quote; the backend is the one that refuses.
    second = compare(knowledge, cart, "40020-000", False, "B")
    assert second["proximaConsulta"]["ferramenta"] == "comprar_cotacao_frete"
    knowledge.learn("/entregas/cotacoes", None, {"status": "blocked"})
    after = compare(knowledge, cart, "40020-000", False, "B")
    assert after["proximaConsulta"] is None
    assert after["decisao"]["lojaEscolhida"] == "A"


def test_a_failed_settlement_is_explained_and_not_suggested_again() -> None:
    knowledge = Knowledge()
    knowledge.learn("/produtos", None, {"status": "free", "data": FIXTURE["vitrine"]})
    cart = CARTS["c01"]
    knowledge.learn(
        "/agregador/cupons",
        None,
        {"status": "not_settled", "reason": "invalid_exact_evm_transaction_failed"},
    )
    result = compare(knowledge, cart["carrinho"], cart["cep"], False, "B")
    assert result["proximaConsulta"] is None
    assert "falhou na rede" in result["aviso"]
    assert "nada foi cobrado" in result["aviso"]
    assert "Isso não foi o teto" in result["aviso"]
    assert "bloqueou" not in result["aviso"]
    assert result["decisao"]["certa"] is False
    assert knowledge.coupons is None


def test_a_failed_shipping_quote_does_not_stop_the_coupons() -> None:
    # Only the query that failed is held back; one that never failed is still suggested.
    knowledge = Knowledge()
    knowledge.learn("/produtos", None, {"status": "free", "data": FIXTURE["vitrine"]})
    knowledge.learn("/entregas/cotacoes", None, {"status": "not_settled"})
    cart = CARTS["c01"]
    result = compare(knowledge, cart["carrinho"], cart["cep"], False, "B")
    assert result["proximaConsulta"]["ferramenta"] == "comprar_cupons_divulgados"
    assert "falhou na rede" in result["aviso"]


def test_without_a_cep_the_shipping_stays_unknown() -> None:
    knowledge = Knowledge()
    knowledge.learn("/produtos", None, {"status": "free", "data": FIXTURE["vitrine"]})
    knowledge.learn("/agregador/cupons", None, paid(FIXTURE["cupons"]))
    cart = CARTS["c01"]
    result = compare(knowledge, cart["carrinho"], None, False, "B")
    assert result["proximaConsulta"] is None
    assert result["decisao"]["lojaEscolhida"] == "A"
    assert result["decisao"]["certa"] is False
    assert result["decisao"]["lojasComInformacaoFaltando"] == ["B"]


def test_a_coupon_confirmed_by_the_store_wins_over_the_public_rules() -> None:
    knowledge = Knowledge()
    knowledge.learn("/produtos", None, {"status": "free", "data": FIXTURE["vitrine"]})
    cart = CARTS["c02"]
    request = {"loja": "B", "carrinho": cart["carrinho"], "perfil": {"primeiraCompra": True}}
    knowledge.learn("/loja/cupons/aplicaveis", request, paid(cart["melhorCupom"]["B"]))
    result = compare(knowledge, cart["carrinho"], cart["cep"], True, "B")
    b = {s["loja"]: s for s in result["lojas"]}["B"]
    assert b["cupom"] == {
        "codigo": "PRIMEIRACOMPRA20",
        "descontoCentavos": 2000,
        "fonte": "melhor cupom da loja",
    }
    # A and C coupons are still unknown, so the next query is the public list.
    assert result["proximaConsulta"]["ferramenta"] == "comprar_cupons_divulgados"


def test_asks_for_the_free_shelf_first() -> None:
    result = compare(Knowledge(), CARTS["c01"]["carrinho"], "01001-000", False, None)
    assert result["proximaConsulta"]["ferramenta"] == "ver_vitrine"


@pytest.mark.parametrize(
    "outcome",
    [
        {"status": "blocked", "data": FIXTURE["cupons"]},
        {"status": "not_settled", "data": FIXTURE["cupons"]},
        {"status": "paid", "data": "texto"},
        {"status": "paid", "data": {"outra": 1}},
    ],
)
def test_learns_nothing_from_a_failed_or_unexpected_answer(outcome: dict[str, Any]) -> None:
    knowledge = Knowledge()
    knowledge.learn("/agregador/cupons", None, outcome)
    assert knowledge.coupons is None


def coupon(**overrides: Any) -> dict:
    base = {
        "codigo": "X",
        "loja": "A",
        "vigente": True,
        "desconto": {"tipo": "fixo", "valorCentavos": 5000},
        "regras": {"minimoCentavos": 0, "somentePrimeiraCompra": False, "categorias": "todas"},
    }
    return {**base, **overrides}


@pytest.mark.parametrize(
    ("public", "first", "discount"),
    [
        (coupon(), False, 5000),
        (coupon(vigente=False), False, 0),
        (coupon(desconto=None), False, 0),
        (coupon(loja="B"), False, 0),
        (
            coupon(regras={"minimoCentavos": 0, "somentePrimeiraCompra": True}),
            False,
            0,
        ),
        (coupon(regras={"minimoCentavos": 0, "somentePrimeiraCompra": True}), True, 5000),
        (coupon(regras={"minimoCentavos": 50000}), False, 0),
        (coupon(regras={"categorias": ["perifericos"]}), False, 0),
        (coupon(desconto={"tipo": "fixo", "valorCentavos": 99999}), False, 20000),
        (coupon(desconto={"tipo": "percentual", "percentual": 5}), False, 1000),
    ],
)
def test_public_coupon_rules(public: dict, first: bool, discount: int) -> None:
    knowledge = Knowledge()
    knowledge.learn("/produtos", None, {"status": "free", "data": FIXTURE["vitrine"]})
    knowledge.learn("/agregador/cupons", None, paid({"cupons": [public]}))
    cart = [{"produtoId": "fone-bluetooth", "quantidade": 1}]
    result = compare(knowledge, cart, "01001-000", True, "A" if first else None)
    assert {s["loja"]: s for s in result["lojas"]}["A"]["cupom"]["descontoCentavos"] == discount


def test_money_in_reais() -> None:
    assert brl(123456) == "R$ 1.234,56"
    assert brl(-2000) == "-R$ 20,00"
