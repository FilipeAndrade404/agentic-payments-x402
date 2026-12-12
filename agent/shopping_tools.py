"""Tools of the buyer agent. Each one is a fixed seller route: the model decides whether to call
it and with which shopping data, never the path, the price or who gets paid."""

from typing import Literal, TypedDict

from strands import tool

from wallet_client import WalletClient

Store = Literal["A", "B", "C"]
Product = Literal["fone-bluetooth", "mouse-sem-fio", "teclado-mecanico"]


class CartItem(TypedDict):
    produtoId: Product
    quantidade: int


class FinalistOffer(TypedDict):
    loja: Store
    itens: list[CartItem]


def shopping_tools(wallet: WalletClient) -> list:
    @tool
    async def ver_ofertas() -> dict:
        """Grátis. Lista as três consultas pagas do seller: preço em USDC, cobertura e frequência de
        atualização. Use antes de decidir se alguma compra vale a pena."""
        return await wallet.call("/ofertas", "GET")

    @tool
    async def ver_vitrine() -> dict:
        """Grátis. Preços públicos de vitrine de cada loja (A, B e C) e se há frete grátis e
        retirada gratuita, sem cupons."""
        return await wallet.call("/produtos", "GET")

    @tool
    async def comprar_cupons_divulgados() -> dict:
        """Pago (0,01 USDC). Cupons divulgados por todas as lojas, com validade e regras públicas.
        Útil quando ainda não se sabe em qual loja comprar."""
        return await wallet.call("/agregador/cupons", "GET")

    @tool
    async def comprar_melhor_cupom(
        loja: Store, carrinho: list[CartItem], primeira_compra: bool
    ) -> dict:
        """Pago (0,03 USDC). Melhor cupom aceito por UMA loja para este carrinho e perfil, com o
        subtotal depois do desconto.

        Args:
            loja: Loja a consultar: "A", "B" ou "C".
            carrinho: Itens, cada um com produtoId e quantidade (1 a 10).
            primeira_compra: Se é a primeira compra do cliente nesta loja.
        """
        body = {"loja": loja, "carrinho": carrinho, "perfil": {"primeiraCompra": primeira_compra}}
        return await wallet.call("/loja/cupons/aplicaveis", "POST", body)

    @tool
    async def comprar_cotacao_frete(cep: str, ofertas: list[FinalistOffer]) -> dict:
        """Pago (0,02 USDC). Frete e prazo das lojas finalistas (1 a 3) para o CEP. Não use se o
        cliente vai retirar na loja ou se todas as finalistas têm frete grátis.

        Args:
            cep: CEP de entrega, 8 dígitos, com ou sem hífen.
            ofertas: Lojas finalistas, cada uma com loja e itens (produtoId e quantidade).
        """
        return await wallet.call("/entregas/cotacoes", "POST", {"cep": cep, "ofertas": ofertas})

    return [
        ver_ofertas,
        ver_vitrine,
        comprar_cupons_divulgados,
        comprar_melhor_cupom,
        comprar_cotacao_frete,
    ]
