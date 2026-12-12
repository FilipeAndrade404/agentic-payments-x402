# agent

O agente comprador: [Strands](https://strandsagents.com) com um modelo do Amazon Bedrock, empacotado
para o **AgentCore Runtime** (código Python 3.13 em arm64). Ele recebe uma tarefa do backend, consulta
primeiro o que é grátis, decide se alguma informação paga pode mudar a resposta e compra pela
carteira. A resposta sai com o resultado e o total gasto.

## O que o backend manda

```json
{
  "taskId": "…",
  "pergunta": "Onde este fone sai mais barato com entrega? É minha primeira compra na loja B."
}
```

O `taskId` fica preso no `WalletClient` assim que a tarefa começa. **O modelo nunca o vê.**

## Ferramentas

| Ferramenta                  | Rota do seller                 | Custo     |
| --------------------------- | ------------------------------ | --------- |
| `ver_ofertas`               | `GET /ofertas`                 | grátis    |
| `ver_vitrine`               | `GET /produtos`                | grátis    |
| `comprar_cupons_divulgados` | `GET /agregador/cupons`        | 0,01 USDC |
| `comprar_melhor_cupom`      | `POST /loja/cupons/aplicaveis` | 0,03 USDC |
| `comprar_cotacao_frete`     | `POST /entregas/cotacoes`      | 0,02 USDC |

Toda ferramenta chama a Lambda da carteira (`wallet/`), que valida o 402, reserva no teto e só então
assina. O modelo escolhe **se** chama cada ferramenta e com quais dados de compra (loja, carrinho,
CEP). Ele **não** escolhe tarefa, caminho, preço, teto nem destinatário: nenhum desses campos existe
nos schemas das ferramentas, e o teste `test_no_tool_lets_the_model_choose_...` garante isso.

Se uma compra for bloqueada (saldo insuficiente, teto 0), a ferramenta devolve o motivo e o agente
responde com o que já tem. Se a carteira não responder, a ferramenta avisa que o resultado é incerto
e o agente não repete a compra.

## O que o agente devolve

```json
{
  "status": "CONCLUIDA",
  "resposta": "…",
  "gastoUsdc": "0.05",
  "compras": [
    { "rota": "/loja/cupons/aplicaveis", "status": "paid", "gastoUsdc": "0.03" }
  ]
}
```

O total vem dos registros da carteira, não do texto do modelo. Pagamentos `pending` também contam,
porque podem ter sido liquidados.

## Comandos

```bash
uv sync                      # Python 3.13 e dependências do uv.lock
uv run ruff format --check . && uv run ruff check .
uv run pytest                # cobertura >= 80%
uv run python build.py       # dist/agent.zip para o AgentCore (wheels arm64, hashes do lock)
```
