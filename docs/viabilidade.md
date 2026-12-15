# Viabilidade econômica

Simulação de um endpoint do seller na **Base Mainnet** em dois volumes mensais, com receita, custos,
resultado e preço de equilíbrio por consulta. Os custos do **seller** (liquidação, AWS e dados) ficam
separados dos custos do **buyer** (consultas, inferência e custódia).

- **Região:** AWS us-east-1 (N. Virginia).
- **Rede:** Base Mainnet (`eip155:8453`), USDC nativo. As compras da demo aconteceram na Base Sepolia.
- **Data de referência:** preços consultados em 15/12/2026.
- **Cálculo:** [`scripts/viabilidade.py`](../scripts/viabilidade.py), que usa só a biblioteca padrão e gera as tabelas abaixo
  (`python scripts/viabilidade.py`).

## Resumo

- **Seller (`GET /agregador/cupons` a 0,01 USDC):**
  - **1.000 vendas/mês:** resultado de **+US$ 3,99**, com preço de equilíbrio de US$ 0,0060 por consulta. Nesse volume a liquidação é grátis, dentro da franquia da CDP, e o custo é quase todo fixo.
  - **100.000 vendas/mês:** resultado de **+US$ 893,98**, com preço de equilíbrio de US$ 0,0011. A taxa da CDP vira o maior custo (US$ 99).
- **Buyer:** o agente custa **US$ 0,058 por pedido**. Esse valor inclui 0,021 USDC em consultas, US$ 0,036 de inferência e US$ 0,001 de AgentCore. Para comparar, ele entrega **R$ 13,35 (US$ 2,33) de economia** por pedido. O custo é 2,5% do valor entregue.
- **O que mais pesa:**
  - no seller, a liquidação, a partir da 1.001ª venda do mês;
  - no buyer, os tokens de entrada do modelo, que somam 27,5 mil por pedido em 5,65 chamadas.

## Hipóteses

| Hipótese | Valor | Por quê |
| --- | --- | --- |
| Câmbio do USDC | 1 USDC = US$ 1 | Igual ao exemplo do desafio |
| Câmbio do real | US$ 1 = R$ 5,74 | Fechamento de 11/12/2026 ([Brasil 61](https://brasil61.com/n/preco-do-dolar-fecha-em-alta-de-0-11-a-r-5-74-bras2617608.amp)) |
| Preço do ETH | US$ 1.450,43 | 11/12/2026 ([Fortune](https://fortune.com/article/price-of-ethereum-12-11-2026/)), só para a liquidação própria |
| Free tier da AWS | Ignorado | Conservador. A exceção é o Cognito, que tem 10 mil MAU grátis permanentes e cobre os usuários convidados |
| Dados do seller | US$ 5/mês fixos | Fonte e curadoria dos cupons. Os dados da demo são fictícios, então o valor é uma hipótese, igual ao custo fixo do exemplo do PDF |
| Durações das Lambdas | 402 em 0,05 s; venda paga em 2 s; compra na carteira em 2,5 s | Estimadas pela latência da demo (a venda paga espera a verificação e a liquidação no facilitador) |
| Consumo do buyer | Medido | Rodada V5 do KPI, 20 pedidos, CloudWatch de 15/12/2026, 08:05–08:40 UTC |

## Seller: um endpoint, `GET /agregador/cupons` a 0,01 USDC

É a consulta comprada em **100% dos pedidos** na rodada V5 do KPI (o frete foi comprado em 55%).

| Custo | Tipo | Valor |
| --- | --- | --- |
| Chave KMS do seller (endereço `payTo`) | fixo | US$ 1,00/mês |
| Dados (hipótese) | fixo | US$ 5,00/mês |
| API Gateway HTTP API (402 + chamada paga) | por venda | US$ 0,0000020 |
| Lambda do seller, arm, 256 MB (0,05 s + 2 s) | por venda | US$ 0,0000072 |
| Logs (2 KB) | por venda | US$ 0,0000010 |
| **Liquidação pelo facilitador da CDP** | por venda | grátis até 1.000/mês; depois **US$ 0,001** |
| **Liquidação própria** (alternativa) | por venda | **≈ US$ 0,00077** (gas na Base) |

A liquidação própria custa 65.000 gas (`transferWithAuthorization`) × 0,005 gwei (base fee mínimo da Base) × US$ 1.450,43 = US$ 0,00047 de execução na L2. A isso somam-se ≈ US$ 0,0003 da taxa de publicação na L1, que é uma hipótese: cerca de 4 vezes a taxa L1 de uma transferência simples de USDC, porque o calldata carrega a assinatura.

### Com o facilitador da CDP

| Vendas/mês | Receita | Liquidação | AWS | Dados | Custo total | Resultado | Equilíbrio/consulta |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.000 | US$ 10,00 | US$ 0,00 | US$ 1,01 | US$ 5,00 | US$ 6,01 | **US$ 3,99** | US$ 0,00601 |
| 100.000 | US$ 1.000,00 | US$ 99,00 | US$ 2,02 | US$ 5,00 | US$ 106,02 | **US$ 893,98** | US$ 0,00106 |

### Com liquidação própria

| Vendas/mês | Receita | Liquidação | AWS | Dados | Custo total | Resultado | Equilíbrio/consulta |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.000 | US$ 10,00 | US$ 0,77 | US$ 1,01 | US$ 5,00 | US$ 6,78 | US$ 3,22 | US$ 0,00678 |
| 100.000 | US$ 1.000,00 | US$ 77,14 | US$ 2,02 | US$ 5,00 | US$ 84,16 | US$ 915,84 | US$ 0,00084 |

**Leitura:**
- **Até 1.000 vendas por mês, a CDP é a escolha clara.** A liquidação sai de graça, e ela ainda verifica, liquida e faz a triagem KYT.
- **Com 100 mil vendas**, liquidar por conta própria economizaria uns US$ 22 por mês. Em troca, o seller teria de manter a infraestrutura de liquidação, o saldo de ETH para gas e a triagem de transações, o que tende a custar mais que a diferença.
- **O gas na Base varia.** Em congestionamento, uma transferência de USDC chega a US$ 0,01–0,05, e aí a CDP (US$ 0,001 fixo) fica bem mais barata. Com o **esquema `batch-settlement`** da CDP, várias vendas viram uma única transação na rede, o que reduz ainda mais o custo por venda em volume alto.
- **O preço do endpoint tem folga.** O equilíbrio fica entre US$ 0,0011 e US$ 0,0068, então 0,01 USDC cobre os custos com margem nos dois volumes. Abaixo de US$ 0,001, a taxa da CDP sozinha zera a margem.

## Buyer: custo por pedido do agente (medido)

Consumo medido na rodada V5 do KPI, em 20 pedidos:

| Medida | Total | Por pedido |
| --- | ---: | ---: |
| Tokens de entrada (Claude Haiku 4.5, perfil `us.`) | 550.252 | 27.513 |
| Tokens de saída | 20.182 | 1.009 |
| Chamadas ao modelo | 113 | 5,65 |
| AgentCore Runtime: CPU | 0,02225 vCPU-h | 4,0 vCPU-s |
| AgentCore Runtime: memória | 1,1433 GB-h | 206 GB-s |
| Consultas pagas | 31 (0,42 USDC) | 1,55 (0,021 USDC) |
| `kms:Sign` | 31 | 1,55 |

| Item | US$ por pedido | Origem |
| --- | ---: | --- |
| **Consultas** x402 (pagas ao seller) | 0,021000 | medido |
| **Inferência** (Haiku 4.5, US$ 1,10 / 5,50 por milhão no perfil `us.`) | 0,035814 | medido |
| AgentCore Runtime v2 (US$ 0,1276/vCPU-h, US$ 0,0169/GB-h) | 0,001108 | medido |
| **Custódia**: KMS `Sign` (US$ 0,15 por 10 mil) | 0,000023 | medido |
| API Gateway + Lambda da API (POST + polling a cada 3 s) | 0,000007 | hipótese de duração |
| Lambda runner (espera o agente, 12,6 s) | 0,000042 | hipótese de duração |
| Lambda da carteira | 0,000014 | hipótese de duração |
| DynamoDB (tarefa, reserva e confirmação do teto) | 0,000012 | contado no código |
| Logs (10 KB) | 0,000005 | hipótese |
| **Total** | **0,058025** | |

Custo fixo do buyer: a chave KMS da carteira, US$ 1,00/mês. O Cognito fica dentro da franquia
grátis.

| Pedidos/mês | Custo do buyer | Economia entregue (R$ 13,35 = US$ 2,33/pedido) | Resultado para o cliente | Custo máximo por pedido |
| ---: | ---: | ---: | ---: | ---: |
| 1.000 | US$ 59,03 | US$ 2.325,78 | US$ 2.266,76 | US$ 2,33 |
| 100.000 | US$ 5.803,55 | US$ 232.578,40 | US$ 226.774,85 | US$ 2,33 |

O "custo máximo por pedido" é o ponto de equilíbrio do buyer: até esse valor, o agente economiza mais
do que custa. Ele fica em US$ 2,33 por pedido, 40 vezes o custo medido.

**Leitura:**
- **A inferência é 62% do custo do buyer**, e o motivo são os tokens de entrada. O prompt e a
  descrição das ferramentas se repetem em cada uma das 5,65 chamadas ao modelo.
- **Duas otimizações sem mudar o comportamento:**
  - **Cache de prompt:** com 80% da entrada lida do cache, a inferência cairia de US$ 0,036 para cerca de US$ 0,014 por pedido, sem contar a escrita inicial no cache.
  - **Perfil `global.`** do Haiku 4.5: é 10% mais barato que o perfil regional `us.`, mas abre mão de manter os dados nos EUA.
- **As consultas x402** (0,021 USDC) são o segundo maior item. Elas caíram 42% da V4 para a V5
  (0,0365 → 0,021), quando o agente passou a comprar só a consulta sugerida.
- **AgentCore e AWS somam cerca de 2%.** O AgentCore cobra memória enquanto a sessão está aberta
  (206 GB-s por pedido), não só durante o processamento.

## O que não está nas contas

- **Imposto, câmbio do USDC para reais e custo de on-ramp** do buyer.
- **Custo humano** de operar e manter.
- **Variação do preço do ETH**, que afeta só a liquidação própria.
- **Gas pago pelo buyer:** não existe, porque no EIP-3009 o buyer só assina e quem paga o gas é o facilitador.
- **Free tier da AWS**, ignorado de propósito. Com ele, os custos de AWS dos dois lados ficam perto de zero até cerca de 1 milhão de requisições por mês.

## Fontes

| Preço | Valor usado | Fonte |
| --- | --- | --- |
| Facilitador da CDP | 1.000 liquidações/mês grátis; depois US$ 0,001 cada | [CDP: x402 Facilitator](https://docs.cdp.coinbase.com/x402/core-concepts/facilitator) |
| Taxas da Base | base fee mínimo 0,005 gwei; taxa L2 + taxa L1 | [Base: Network Fees](https://docs.base.org/chain/fees) |
| Transferência de USDC na Base | ≈ US$ 0,0004 (15/12/2026) | [Align: stablecoin fees](https://alignlabs.dev/tools/stablecoin-fees) |
| Gas de `transferWithAuthorization` | ≈ 65.000 | [Arc: EIP-3009 relayer](https://docs.arc.io/integrate/relayers-and-paymasters/eip-3009-relayer) |
| AWS KMS | US$ 1/chave/mês; US$ 0,15 por 10 mil `Sign` ECC; fora do free tier | [AWS KMS pricing](https://aws.amazon.com/kms/pricing/) |
| AWS Lambda (arm) | US$ 0,20/milhão; US$ 0,0000133334/GB-s | [AWS Lambda pricing](https://aws.amazon.com/lambda/pricing/), [Metronome](https://metronome.com/pricing-index/aws-lambda) |
| API Gateway HTTP API | US$ 1,00/milhão (primeiros 300 milhões) | [AWS whitepaper: API Gateway pricing](https://docs.aws.amazon.com/whitepapers/latest/best-practices-api-gateway-private-apis-integration/cost-optimization.html) |
| DynamoDB on-demand | US$ 0,625/milhão WRU; US$ 0,125/milhão RRU | [DynamoDB on-demand pricing](https://aws.amazon.com/dynamodb/pricing/on-demand) |
| CloudWatch Logs | US$ 0,50/GB ingerido | [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/) |
| Claude Haiku 4.5 no Bedrock | global US$ 1/5 por milhão; regional (`us.`) +10% = US$ 1,10/5,50 | [Claude no Bedrock: endpoints](https://platform.claude.com/docs/en/build-with-claude/claude-on-amazon-bedrock), [Maxim: us.anthropic.claude-haiku-4-5](https://www.getmaxim.ai/bifrost/llm-cost-calculator/provider/bedrock/model/us.anthropic.claude-haiku-4-5-20251001-v1-0.md) |
| AgentCore Runtime v2 | US$ 0,1276/vCPU-h; US$ 0,0169/GB-h | [AgentCore pricing](https://aws.amazon.com/bedrock/agentcore/pricing/) |
| Amazon Cognito | 10 mil MAU/mês grátis (Lite e Essentials) | [Cognito pricing](https://aws.amazon.com/cognito/pricing) |
