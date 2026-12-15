"""Deterministic price comparison for the buyer agent.

The model reads the order (products, quantities, CEP, pickup, first purchase) and decides what to
buy; this module does every sum, using only what the agent already obtained in this task: the free
shelf, the coupons it bought and the shipping quotes it bought. It also says which paid query, if
any, could still change the answer, so the agent never pays for information that cannot matter.
"""

from dataclasses import dataclass, field
from typing import Any

STORES = ("A", "B", "C")
PATHS = {
    "comprar_cupons_divulgados": "/agregador/cupons",
    "comprar_melhor_cupom": "/loja/cupons/aplicaveis",
    "comprar_cotacao_frete": "/entregas/cotacoes",
}
PRICES_USDC = {
    "comprar_cupons_divulgados": "0.01",
    "comprar_melhor_cupom": "0.03",
    "comprar_cotacao_frete": "0.02",
}


def cart_key(cart: list[dict]) -> tuple:
    return tuple(sorted((str(item["produtoId"]), int(item["quantidade"])) for item in cart))


def cep_digits(cep: str | None) -> str | None:
    if not cep:
        return None
    digits = "".join(ch for ch in cep if ch.isdigit())
    return digits if len(digits) == 8 else None


def brl(cents: int) -> str:
    sign = "-" if cents < 0 else ""
    reais, centavos = divmod(abs(cents), 100)
    return f"{sign}R$ {reais:,}".replace(",", ".") + f",{centavos:02d}"


@dataclass
class Knowledge:
    """What this task already knows, filled in as the tools return data."""

    shelf: dict | None = None
    coupons: list[dict] | None = None
    # (store, cart, first purchase) -> discount in cents (0 = no coupon accepted)
    best_coupon: dict[tuple, tuple[str | None, int]] = field(default_factory=dict)
    # (store, cep digits, cart) -> shipping in cents
    shipping: dict[tuple, int] = field(default_factory=dict)
    # The backend blocked a purchase (ceiling): only it decides, so suggest nothing more to buy.
    blocked: bool = False
    # Paths whose payment did not settle (the facilitator's transaction failed, after the
    # wallet's own retry). Nothing was charged; the query is not suggested again.
    failed: set[str] = field(default_factory=set)

    def learn(self, path: str, request: dict | None, outcome: dict) -> None:
        """Keeps the data of a successful call; a block means the budget is over."""
        if outcome.get("status") == "blocked":
            self.blocked = True
            return
        if outcome.get("status") == "not_settled":
            self.failed.add(path)
            return
        if outcome.get("status") not in ("free", "paid"):
            return
        data = outcome.get("data")
        if not isinstance(data, dict):
            return
        if path == "/produtos" and isinstance(data.get("ofertasPublicas"), list):
            self.shelf = data
        elif path == "/agregador/cupons" and isinstance(data.get("cupons"), list):
            self.coupons = data["cupons"]
        elif path == "/loja/cupons/aplicaveis" and request:
            cupom = data.get("cupom")
            discount = int(cupom["descontoCentavos"]) if isinstance(cupom, dict) else 0
            code = cupom.get("codigo") if isinstance(cupom, dict) else None
            key = (
                request["loja"],
                cart_key(request["carrinho"]),
                bool(request["perfil"]["primeiraCompra"]),
            )
            self.best_coupon[key] = (code, discount)
        elif path == "/entregas/cotacoes" and request:
            cep = cep_digits(request.get("cep"))
            carts = {offer["loja"]: cart_key(offer["itens"]) for offer in request["ofertas"]}
            for quote in data.get("cotacoes", []):
                store = quote.get("loja")
                if store in carts and cep:
                    self.shipping[(store, cep, carts[store])] = int(quote["freteCentavos"])


def _offer(shelf: dict, store: str, product: str) -> dict | None:
    for offer in shelf["ofertasPublicas"]:
        if offer.get("loja") == store and offer.get("produtoId") == product:
            return offer
    return None


def _category(shelf: dict, product: str) -> str | None:
    for item in shelf.get("produtos", []):
        if item.get("id") == product:
            return item.get("categoria")
    return None


def _coupon_from_rules(
    shelf: dict, coupon: dict, store: str, cart: list[dict], first_purchase: bool
) -> int:
    """The discount a public coupon gives this cart, by its public rules (0 if it does not apply).
    Same rules the store applies: validity, first purchase, categories, minimum on the eligible
    subtotal, percentage rounded half up or a fixed amount capped at the subtotal."""
    rules = coupon.get("regras", {})
    discount = coupon.get("desconto")
    if coupon.get("loja") != store or not coupon.get("vigente") or not isinstance(discount, dict):
        return 0
    if rules.get("somentePrimeiraCompra") and not first_purchase:
        return 0
    categories = rules.get("categorias", "todas")
    base = 0
    for item in cart:
        if categories != "todas" and _category(shelf, item["produtoId"]) not in categories:
            continue
        offer = _offer(shelf, store, item["produtoId"])
        base += int(offer["precoCentavos"]) * int(item["quantidade"]) if offer else 0
    if base == 0 or base < int(rules.get("minimoCentavos", 0)):
        return 0
    if discount.get("tipo") == "percentual":
        return (base * int(discount["percentual"]) + 50) // 100
    return min(int(discount.get("valorCentavos", 0)), base)


def compare(
    knowledge: Knowledge,
    cart: list[dict],
    cep: str | None,
    pickup: bool,
    first_purchase_store: str | None,
) -> dict[str, Any]:
    """Final price per store with what is known, the cheapest one, and the next query worth
    buying, if one could still change the answer. Whether it fits the ceiling is for the backend
    to decide: after a blocked purchase, nothing more is suggested."""
    shelf = knowledge.shelf
    if shelf is None:
        return {
            "erro": "Chame ver_vitrine antes de comparar.",
            "proximaConsulta": {"ferramenta": "ver_vitrine", "precoUsdc": "0"},
        }
    digits = cep_digits(cep)
    key = cart_key(cart)
    stores: list[dict[str, Any]] = []
    for store in STORES:
        offers = [_offer(shelf, store, item["produtoId"]) for item in cart]
        if any(offer is None for offer in offers):
            continue
        subtotal = sum(
            int(offer["precoCentavos"]) * int(item["quantidade"])
            for offer, item in zip(offers, cart, strict=True)
        )
        first = first_purchase_store == store

        # Coupon: confirmed by the store, else by the public rules, else unknown.
        coupon: dict[str, Any]
        confirmed = knowledge.best_coupon.get((store, key, first))
        if confirmed is not None:
            code, discount = confirmed
            coupon = {"codigo": code, "descontoCentavos": discount, "fonte": "melhor cupom da loja"}
        elif knowledge.coupons is not None:
            best = max(
                (
                    (_coupon_from_rules(shelf, c, store, cart, first), c.get("codigo"))
                    for c in knowledge.coupons
                ),
                default=(0, None),
            )
            coupon = {
                "codigo": best[1] if best[0] > 0 else None,
                "descontoCentavos": best[0],
                "fonte": "cupons divulgados",
            }
        else:
            coupon = {"codigo": None, "descontoCentavos": None, "fonte": "não consultado"}

        # Delivery: free pickup, free shipping, a bought quote, or unknown.
        delivery: dict[str, Any]
        if pickup and all(offer["retiradaGratis"] for offer in offers):
            delivery = {"tipo": "retirada gratuita", "freteCentavos": 0}
        elif all(offer["freteGratis"] for offer in offers):
            delivery = {"tipo": "frete grátis", "freteCentavos": 0}
        elif digits and (store, digits, key) in knowledge.shipping:
            delivery = {"tipo": "frete", "freteCentavos": knowledge.shipping[(store, digits, key)]}
        else:
            delivery = {"tipo": "frete não cotado", "freteCentavos": None}

        discount = coupon["descontoCentavos"]
        freight = delivery["freteCentavos"]
        known = subtotal - (discount or 0) + (freight or 0)
        stores.append(
            {
                "loja": store,
                "subtotalCentavos": subtotal,
                "cupom": coupon,
                "entrega": delivery,
                "totalCentavos": known if discount is not None and freight is not None else None,
                # Lowest it could still be: unknown shipping as free. An unknown coupon has no
                # bound, which is why coupons are bought first.
                "totalSemFreteDesconhecidoCentavos": known,
            }
        )

    complete = [s for s in stores if s["totalCentavos"] is not None]
    best_known = min(complete, key=lambda s: (s["totalCentavos"], s["loja"]), default=None)
    next_query = _next_query(stores, best_known, cart, digits)
    notes = []
    if knowledge.failed:
        names = ", ".join(sorted(knowledge.failed))
        notes.append(
            f"A liquidação de {names} falhou na rede (o facilitador recusou a transação, mesmo "
            "depois de uma nova tentativa). A reserva foi devolvida e nada foi cobrado. Isso não "
            "foi o teto."
        )
    if knowledge.blocked:
        notes.append("O backend bloqueou uma compra por causa do teto.")
    if next_query and (
        knowledge.blocked or PATHS.get(next_query["ferramenta"]) in knowledge.failed
    ):
        next_query = None
        notes.append("A decisão usa o que já se sabe.")
    note = " ".join(notes) if notes else None

    # Without full information, prefer stores whose delivery cost is known, then the lowest known
    # total (an unknown coupon counts as none).
    ranking = sorted(
        stores,
        key=lambda s: (
            s["entrega"]["freteCentavos"] is None,
            s["totalSemFreteDesconhecidoCentavos"],
            s["loja"],
        ),
    )
    chosen = best_known if next_query is None and best_known is not None else None
    if chosen is None and next_query is None and ranking:
        chosen = ranking[0]
    result: dict[str, Any] = {
        "lojas": [
            {
                **s,
                "total": brl(s["totalCentavos"]) if s["totalCentavos"] is not None else None,
            }
            for s in stores
        ],
        "melhorAteAgora": (
            {"loja": best_known["loja"], "total": brl(best_known["totalCentavos"])}
            if best_known
            else None
        ),
        "proximaConsulta": next_query,
        # Said in words too: in the V4 run the model kept buying the store's coupon after the
        # public list had already answered it.
        "instrucao": (
            f"Compre agora {next_query['ferramenta']} e chame comparar_lojas de novo. "
            "Não compre nenhuma outra consulta."
            if next_query
            else "Não compre mais nada: responda com a decisao."
        ),
    }
    if chosen is not None:
        total = chosen["totalSemFreteDesconhecidoCentavos"]
        # Certain only if nothing unknown could still beat the chosen store.
        doubts = [
            s["loja"]
            for s in stores
            if s is not chosen
            and (
                s["cupom"]["descontoCentavos"] is None
                or (s["totalCentavos"] is None and s["totalSemFreteDesconhecidoCentavos"] < total)
            )
        ]
        certain = chosen["totalCentavos"] is not None and not doubts
        result["decisao"] = {
            "lojaEscolhida": chosen["loja"],
            "total": brl(total),
            "certa": certain,
            **({} if certain else {"lojasComInformacaoFaltando": doubts or [chosen["loja"]]}),
        }
    if note:
        result["aviso"] = note
    return result


def _next_query(
    stores: list[dict], best_known: dict | None, cart: list[dict], digits: str | None
) -> dict | None:
    # 1. Coupons first: one cheap call covers every store, and an unknown coupon has no bound.
    if any(s["cupom"]["descontoCentavos"] is None for s in stores):
        return {
            "ferramenta": "comprar_cupons_divulgados",
            "precoUsdc": PRICES_USDC["comprar_cupons_divulgados"],
            "motivo": "Os cupons ainda não foram consultados e podem mudar a loja mais barata.",
        }
    # 2. Shipping of every store that could still beat the best complete total.
    limit = best_known["totalCentavos"] if best_known else None
    finalists = [
        s["loja"]
        for s in stores
        if s["entrega"]["freteCentavos"] is None
        and (limit is None or s["totalSemFreteDesconhecidoCentavos"] < limit)
    ]
    if finalists and digits:
        return {
            "ferramenta": "comprar_cotacao_frete",
            "precoUsdc": PRICES_USDC["comprar_cotacao_frete"],
            "motivo": "O frete destas lojas ainda pode mudar a loja mais barata.",
            "argumentos": {
                "cep": f"{digits[:5]}-{digits[5:]}",
                "ofertas": [{"loja": store, "itens": cart} for store in finalists],
            },
        }
    return None
