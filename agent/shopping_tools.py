"""Tools of the buyer agent. Each seller tool is a fixed route: the model decides whether to call
it and with which shopping data, never the path, the price or who gets paid. comparar_lojas is
local and free: it does the sums with what the other tools already returned."""

from typing import Literal, TypedDict

from strands import tool

from comparison import Knowledge, compare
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
    knowledge = Knowledge()

    async def call(path: str, method: str, body: dict | None = None) -> dict:
        summary = await wallet.call(path, method, body)
        knowledge.learn(path, body, summary)
        return summary

    @tool
    async def ver_ofertas() -> dict:
        """Grátis. Lista as três consultas pagas do seller: preço em USDC, cobertura e frequência de
        atualização. Use antes de decidir se alguma compra vale a pena."""
        return await call("/ofertas", "GET")

    @tool
    async def ver_vitrine() -> dict:
        """Grátis. Preços públicos de vitrine de cada loja (A, B e C) e se há frete grátis e
        retirada gratuita, sem cupons."""
        return await call("/produtos", "GET")

    @tool
    async def comprar_cupons_divulgados() -> dict:
        """Pago (0,01 USDC). Cupons divulgados pelas três lojas, com o desconto, a validade e as
        regras públicas de cada um. Com eles, comparar_lojas já calcula o desconto de cada loja."""
        return await call("/agregador/cupons", "GET")

    @tool
    async def comprar_melhor_cupom(
        loja: Store, carrinho: list[CartItem], primeira_compra: bool
    ) -> dict:
        """Pago (0,03 USDC). Só use se o cliente pedir explicitamente o cupom confirmado pela
        própria loja. Os cupons divulgados (0,01 USDC, todas as lojas) já trazem o desconto e
        comparar_lojas já aplica as regras: depois deles, esta consulta não muda a resposta.
        Devolve o melhor cupom aceito por UMA loja para este carrinho e perfil.

        Args:
            loja: Loja a consultar: "A", "B" ou "C".
            carrinho: Itens, cada um com produtoId e quantidade (1 a 10).
            primeira_compra: Se é a primeira compra do cliente nesta loja.
        """
        body = {"loja": loja, "carrinho": carrinho, "perfil": {"primeiraCompra": primeira_compra}}
        return await call("/loja/cupons/aplicaveis", "POST", body)

    @tool
    async def comprar_cotacao_frete(cep: str, ofertas: list[FinalistOffer]) -> dict:
        """Pago (0,02 USDC). Frete e prazo das lojas finalistas (1 a 3) para o CEP. Não use se o
        cliente vai retirar na loja ou se todas as finalistas têm frete grátis.

        Args:
            cep: CEP de entrega, 8 dígitos, com ou sem hífen.
            ofertas: Lojas finalistas, cada uma com loja e itens (produtoId e quantidade).
        """
        return await call("/entregas/cotacoes", "POST", {"cep": cep, "ofertas": ofertas})

    @tool
    async def comparar_lojas(
        carrinho: list[CartItem],
        retirada: bool,
        cep: str | None = None,
        primeira_compra_na_loja: Store | None = None,
    ) -> dict:
        """Grátis e local: faz TODAS as contas. Preço final de cada loja (vitrine x quantidade,
        menos o melhor cupom conhecido, mais o frete ou a retirada) só com o que já foi obtido
        nesta tarefa, a loja mais barata e a próxima consulta paga que ainda pode mudar a resposta
        (proximaConsulta), ou nenhuma. Chame de novo depois de cada compra.

        Args:
            carrinho: Itens do pedido, cada um com produtoId e quantidade (1 a 10).
            retirada: true se o cliente prefere retirar na loja.
            cep: CEP de entrega, se o cliente informou.
            primeira_compra_na_loja: "A", "B" ou "C" se o cliente disse que é a primeira compra
                nessa loja; senão, omita.
        """
        if knowledge.shelf is None:
            await call("/produtos", "GET")
        return compare(
            knowledge,
            [dict(item) for item in carrinho],
            cep,
            retirada,
            primeira_compra_na_loja,
        )

    return [
        ver_ofertas,
        ver_vitrine,
        comprar_cupons_divulgados,
        comprar_melhor_cupom,
        comprar_cotacao_frete,
        comparar_lojas,
    ]
