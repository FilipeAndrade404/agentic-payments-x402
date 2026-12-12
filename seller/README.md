# seller

API do **seller** da trilha **Compras** ("qual loja oferece o menor preço final?"). Três rotas
pagas por **x402 v2** na **Base Sepolia** (USDC de teste) e duas rotas gratuitas. Os dados de
negócio são **fictícios** (`src/catalog.ts`).

| Rota                           | Preço     | Entrega                                                                   |
| ------------------------------ | --------- | ------------------------------------------------------------------------- |
| `GET /agregador/cupons`        | 0,01 USDC | Cupons das lojas A, B e C, com validade e regras públicas                 |
| `POST /loja/cupons/aplicaveis` | 0,03 USDC | Melhor cupom aceito para um carrinho e perfil, com subtotal após desconto |
| `POST /entregas/cotacoes`      | 0,02 USDC | Frete e prazo das lojas finalistas para o CEP                             |
| `GET /ofertas`                 | grátis    | Preço, cobertura e atualização de cada oferta paga                        |
| `GET /produtos`                | grátis    | Preços de vitrine das lojas (o que qualquer pessoa vê sem pagar)          |

Sem pagamento, cada rota paga responde **HTTP 402** com o cabeçalho `PAYMENT-REQUIRED`
(rede `eip155:84532`, ativo USDC, valor e endereço de recebimento). Com um `PAYMENT-SIGNATURE`
válido, o facilitador verifica o pagamento, a rota responde e só então o pagamento é liquidado.
**Entrada inválida responde 400 e não é cobrada.**

As rotas não usam Cognito: o desafio exige que clientes x402 consultem as ofertas e paguem sem
login. O controle de acesso das rotas pagas é o próprio pagamento.

## Exemplo do desafio

> "Onde este fone sai mais barato com entrega? É minha primeira compra na loja B."

| Loja | Vitrine (grátis) | Cupom aplicável (0,03)         | Frete para 01310-100 (0,02) | Total com entrega |
| ---- | ---------------- | ------------------------------ | --------------------------- | ----------------- |
| A    | R$ 200,00        | nenhum                         | grátis                      | **R$ 200,00**     |
| B    | R$ 200,00        | `PRIMEIRACOMPRA20` → R$ 180,00 | R$ 28,00                    | R$ 208,00         |

Com entrega, **A vence**. Com retirada gratuita, **B vence** (R$ 180) e a consulta de frete perde a
utilidade. O teste `the example from the challenge` em `test/app.test.ts` reproduz esse caso.

## Recebimento

O USDC vai para o endereço de uma chave **AWS KMS** `ECC_SECG_P256K1` só do seller. A Lambda lê a
chave pública (`kms:GetPublicKey`) uma vez por _cold start_ e calcula o endereço
(`src/wallet-address.ts`). Ela **não pode assinar**: a role não tem `kms:Sign`.

## Comandos

```bash
npm ci
npm run check   # format, lint, tipos, testes (cobertura >= 80%) e build da Lambda (dist/lambda.mjs)
```

Os testes usam um facilitador em memória: provam o HTTP 402, os preços, a liquidação só em
respostas de sucesso e as regras de negócio sem carteira nem rede.

Depois do deploy (manual, em `infra/`), confira o 402 de uma rota paga:

```bash
curl -i "$SELLER_API_URL/agregador/cupons"     # HTTP/2 402 + payment-required
curl "$SELLER_API_URL/ofertas"                 # grátis
```
