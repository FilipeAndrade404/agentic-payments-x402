"""Viabilidade econômica do agentic-payments-x402 na Base Mainnet (us-east-1).

Uso: python scripts/viabilidade.py > /tmp/tabelas.md

Só a biblioteca padrão. Cada preço vem com a fonte em docs/viabilidade.md; cada consumo é medido
(rodada V5 do KPI, 15/12/2026) ou é uma hipótese marcada como tal. 1 USDC = US$ 1.
"""

from dataclasses import dataclass

# --- Preços (US$) -----------------------------------------------------------------------------
CDP_FREE_TX = 1_000  # liquidações grátis por mês no facilitador da CDP
CDP_PER_TX = 0.001  # por liquidação além da franquia
KMS_KEY_MONTH = 1.00  # por chave KMS por mês
KMS_ASYM_PER_REQ = 0.15 / 10_000  # Sign com chave ECC (fora do free tier)
APIGW_HTTP_PER_REQ = 1.00 / 1_000_000  # HTTP API, primeiros 300 milhões
LAMBDA_PER_REQ = 0.20 / 1_000_000
LAMBDA_ARM_GB_S = 0.0000133334
DDB_WRU = 0.625 / 1_000_000
DDB_RRU = 0.125 / 1_000_000
LOGS_PER_GB = 0.50
HAIKU_US_IN = 1.10 / 1_000_000  # perfil us. (regional): +10% sobre o global de US$ 1 / 5
HAIKU_US_OUT = 5.50 / 1_000_000
AGENTCORE_VCPU_H = 0.1276  # Runtime v2 (arm, consumo)
AGENTCORE_GB_H = 0.0169

# --- Base Mainnet (para liquidação própria) ----------------------------------------------------
ETH_USD = 1_450.43  # Fortune, 11/12/2026
BASE_MIN_BASE_FEE_GWEI = 0.005  # docs.base.org
GAS_TRANSFER_WITH_AUTH = 65_000  # transferWithAuthorization (docs da Circle/Arc)
L1_FEE_PER_TX = 0.0003  # hipótese: ~4x o L1 de uma transferência simples (assinatura no calldata)
SELF_SETTLE_GAS = GAS_TRANSFER_WITH_AUTH * BASE_MIN_BASE_FEE_GWEI * 1e-9 * ETH_USD + L1_FEE_PER_TX

GB = 1024**3


@dataclass
class Line:
    item: str
    value: float
    note: str = ""


def lambda_cost(invocations: float, seconds: float, memory_mb: int) -> float:
    return invocations * LAMBDA_PER_REQ + invocations * seconds * memory_mb / 1024 * LAMBDA_ARM_GB_S


# --- Seller: um endpoint, GET /agregador/cupons a 0,01 USDC -----------------------------------
PRICE = 0.01
SELLER_DATA_MONTH = 5.00  # hipótese: fonte e curadoria dos cupons (mesmo valor do exemplo do PDF)


def seller_variable_per_sale() -> list[Line]:
    return [
        Line("API Gateway (402 + chamada paga)", 2 * APIGW_HTTP_PER_REQ),
        Line(
            "Lambda do seller (402 em 0,05 s + paga em 2 s, 256 MB)",
            lambda_cost(1, 0.05, 256) + lambda_cost(1, 2.0, 256),
        ),
        Line("Logs (2 KB por venda)", 2 * 1024 / GB * LOGS_PER_GB),
    ]


def seller_month(sales: int, settlement: str) -> dict[str, float]:
    variable = sum(line.value for line in seller_variable_per_sale()) * sales
    if settlement == "cdp":
        settle = max(0, sales - CDP_FREE_TX) * CDP_PER_TX
    else:
        settle = sales * SELF_SETTLE_GAS
    fixed = KMS_KEY_MONTH + SELLER_DATA_MONTH
    revenue = sales * PRICE
    cost = fixed + variable + settle
    return {
        "vendas": sales,
        "receita": revenue,
        "liquidacao": settle,
        "aws": variable + KMS_KEY_MONTH,
        "dados": SELLER_DATA_MONTH,
        "custo": cost,
        "resultado": revenue - cost,
        "equilibrio": cost / sales,
    }


# --- Buyer: um pedido do agente (medido na rodada V5 do KPI) -----------------------------------
QUERIES_USDC = 0.021  # média por pedido, V5 (20 pedidos, 0,42 USDC)
PAID_PER_ORDER = 31 / 20  # consultas pagas por pedido na V5
WALLET_CALLS = 1 + PAID_PER_ORDER  # vitrine + compras
TASK_SECONDS = 12.6  # intervalo médio entre tarefas na V5 (inclui o polling de 3 s)


@dataclass
class Measured:
    input_tokens: float
    output_tokens: float
    agentcore_vcpu_h: float
    agentcore_gb_h: float
    orders: int = 20


def buyer_per_order(m: Measured) -> list[Line]:
    polls = TASK_SECONDS / 3
    return [
        Line("Consultas x402 (pagas ao seller)", QUERIES_USDC, "medido"),
        Line(
            "Inferência (Claude Haiku 4.5, perfil us.)",
            (m.input_tokens * HAIKU_US_IN + m.output_tokens * HAIKU_US_OUT) / m.orders,
            "medido",
        ),
        Line(
            "AgentCore Runtime (CPU + memória)",
            (m.agentcore_vcpu_h * AGENTCORE_VCPU_H + m.agentcore_gb_h * AGENTCORE_GB_H) / m.orders,
            "medido",
        ),
        Line("Custódia: KMS Sign", PAID_PER_ORDER * KMS_ASYM_PER_REQ, "medido (1 Sign por compra)"),
        Line(
            "API Gateway + Lambda da API (POST + polling)",
            (1 + polls) * APIGW_HTTP_PER_REQ + lambda_cost(1 + polls, 0.05, 256),
            "hipótese de duração",
        ),
        Line(
            "Lambda runner (espera o agente, 256 MB)",
            lambda_cost(1, TASK_SECONDS, 256),
            "hipótese de duração",
        ),
        Line(
            "Lambda da carteira (vitrine 0,3 s; compra 2,5 s)",
            lambda_cost(1, 0.3, 256) + lambda_cost(PAID_PER_ORDER, 2.5, 256),
            "hipótese de duração",
        ),
        Line(
            "DynamoDB (tarefa + reserva/confirmação do teto)",
            (5 + 8 * PAID_PER_ORDER) * DDB_WRU + (polls + 2 * PAID_PER_ORDER) * DDB_RRU,
            "contado no código",
        ),
        Line("Logs (10 KB por pedido)", 10 * 1024 / GB * LOGS_PER_GB, "hipótese"),
    ]


BUYER_FIXED_MONTH = KMS_KEY_MONTH  # chave da carteira; Cognito dentro de 10 mil MAU grátis


def money(value: float, digits: int = 2) -> str:
    text = f"{value:,.{digits}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"-US$ {text[1:]}" if value < 0 else f"US$ {text}"


def main(m: Measured, savings_brl: float, brl_per_usd: float) -> None:
    volumes = (1_000, 100_000)
    print("## Seller: GET /agregador/cupons a 0,01 USDC\n")
    print("Custo variável por venda (sem a liquidação):\n")
    for line in seller_variable_per_sale():
        print(f"- {line.item}: {money(line.value, 7)}")
    print(f"\nLiquidação própria estimada: {money(SELF_SETTLE_GAS, 5)} por transação\n")
    for settlement, title in (("cdp", "facilitador da CDP"), ("self", "liquidação própria")):
        print(f"### Com {title}\n")
        print(
            "| Vendas/mês | Receita | Liquidação | AWS | Dados | Custo total | Resultado"
            " | Equilíbrio/consulta |"
        )
        print("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |")
        for volume in volumes:
            r = seller_month(volume, settlement)
            print(
                f"| {volume:,}".replace(",", ".")
                + f" | {money(r['receita'])} | {money(r['liquidacao'])} | {money(r['aws'])}"
                + f" | {money(r['dados'])} | {money(r['custo'])} | {money(r['resultado'])}"
                + f" | {money(r['equilibrio'], 5)} |"
            )
        print()

    lines = buyer_per_order(m)
    per_order = sum(line.value for line in lines)
    savings_usd = savings_brl / brl_per_usd
    print("## Buyer: custo por pedido (rodada V5)\n")
    print("| Item | US$ por pedido | Origem |")
    print("| --- | ---: | --- |")
    for line in lines:
        print(f"| {line.item} | {money(line.value, 6)} | {line.note} |")
    print(f"| **Total** | **{money(per_order, 6)}** | |\n")
    brl = f"{savings_brl:.2f}".replace(".", ",")
    print(f"Economia média entregue: R$ {brl} = {money(savings_usd, 4)} por pedido\n")
    print(
        "| Pedidos/mês | Custo do buyer | Economia entregue | Resultado para o cliente"
        " | Custo máx. por pedido |"
    )
    print("| ---: | ---: | ---: | ---: | ---: |")
    for volume in volumes:
        cost = per_order * volume + BUYER_FIXED_MONTH
        value = savings_usd * volume
        cells = [money(cost), money(value), money(value - cost), money(savings_usd, 4)]
        print(f"| {volume:,}".replace(",", ".") + " | " + " | ".join(cells) + " |")


if __name__ == "__main__":
    # CloudWatch, 15/12/2026 08:05-08:40 UTC (só a rodada V5: 20 pedidos, 113 chamadas ao modelo)
    main(
        Measured(
            input_tokens=550_252,
            output_tokens=20_182,
            agentcore_vcpu_h=0.022246922777786997,
            agentcore_gb_h=1.143280133582494,
        ),
        savings_brl=13.35,
        brl_per_usd=5.74,
    )
