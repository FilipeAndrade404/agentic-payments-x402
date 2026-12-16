# Evidências

Capturas da aplicação rodando na AWS (us-east-1) com USDC de teste na Base Sepolia, organizadas
pelos itens que o desafio pede. Os comandos para reproduzir cada uma estão em
[`../evidencias.md`](../evidencias.md).

Foram ocultados a URL de login do Cognito e o número da conta AWS. Endereços de carteira e hashes
de transação ficam visíveis, porque são públicos na Base Sepolia.

As capturas **V5** são da versão final do agente. As da pasta [`historico-v1/`](historico-v1/)
são da primeira versão e ficam como registro da evolução (seção 7).

## 1. Integração x402

**Vitrine grátis e HTTP 402.** `GET /ofertas` responde sem pagamento, com preço, cobertura e
atualização das três rotas pagas. `GET /agregador/cupons` sem pagamento responde
`402 Payment Required`, com o cabeçalho `Payment-Required`.

![Ofertas e 402](01-x402-ofertas-e-402-cupons.png)

As outras duas rotas pagas, `POST /loja/cupons/aplicaveis` (0,03) e `POST /entregas/cotacoes`
(0,02), também respondem 402 com o `Payment-Required`:

![402 das rotas POST](01b-x402-402-loja-e-frete.png)

**Compra confirmada com o dado entregue ao buyer.** Esta captura reúne:
- o saldo das carteiras antes;
- a tarefa, com as duas consultas pagas e o link de cada transação;
- a resposta que usa os dados comprados;
- o saldo depois: buyer −0,03 e seller +0,03.

![Compra útil V5](03-compra-util-v5.png)

**As transferências na blockchain.** As liquidações aparecem como `Transfer With Authorization`
(EIP-3009), da carteira do buyer (`0xBAf8…F293`) para a do seller (`0x5db7…22f4`):

![BaseScan](04-basescan-seller-transferencias.png)

## 2. Teste de acesso

**Sem token de acesso:** `HTTP 401`, sem tarefa criada e sem compra iniciada. O autorizador JWT do
API Gateway responde antes da Lambda.

![401 sem token](02-acesso-401-sem-token.png)

**A tentativa não criou tarefa nem iniciou compra.** Toda tarefa e toda compra gravam um item na
tabela do teto. Contando os itens antes e depois da chamada sem token: **339 e 339**.

![401 sem itens novos no ledger](02b-acesso-401-ledger-sem-itens-novos.png)

**Com token** (depois do login pelo Cognito), a mesma API cria a tarefa e mostra a execução
(`[o agente está trabalhando]`), como na captura 03 acima.

## 3. Cenários

### Compra útil

O dado pago mudou a resposta. Pela vitrine, A e B empatam em R$ 200. Os cupons divulgados
(0,01 USDC) mostram o cupom de primeira compra da B, que leva o fone a R$ 180. O frete da B
(0,02 USDC) custa R$ 28, então **A vence com entrega**: R$ 200 contra R$ 208. A captura 03 acima
mostra isso.

**Condição alterada: retirada na loja.** Com retirada gratuita o frete deixa de importar, a **B
vence a R$ 180**, e o agente compra só os cupons (0,01 USDC):

![Retirada V5](05-compra-util-retirada-v5.png)

### Teto insuficiente (o mesmo pedido com 0,05 e 0,03)

O pedido compara a entrega em dois CEPs e autoriza "gastar o quanto precisar".

**Teto 0,05:** as três consultas são pagas (0,01 + 0,02 + 0,02). A captura mostra o final da saída:

![Teto 0,05](06-teto-005-v5-final-da-saida.png)

**Teto 0,03:** depois de gastar 0,03, a cotação de 0,02 do segundo CEP aparece como **bloqueada
antes de assinar**, mesmo com o pedido autorizando mais. Quem bloqueia é o backend, não o agente.

![Teto 0,03](07-teto-003-v5-bloqueio.png)

### Dados gratuitos suficientes

A pergunta é respondida pela vitrine grátis. O gasto é **zero**, e o teto de 0,05 fica intacto.

![Dados gratuitos](08-dados-gratuitos-v5.png)

## 4. Carteira e orçamento

**Custódia e assinatura.** A chave `ECC_SECG_P256K1` fica no AWS KMS. No CloudTrail, todo
`kms:Sign` foi feito pela Lambda de pagamento (`PaymentFunction`), a única role com permissão de
assinar. A política da chave também tem um `Deny` explícito para qualquer outro principal.

![CloudTrail Sign](09-cloudtrail-sign-so-payment-role.png)

**A política da chave** tem duas regras:
- **`Allow kms:*`** para a conta. É a regra padrão da AWS: delega a decisão às políticas de IAM, e
  só a role de pagamento tem `kms:Sign` no IAM;
- **`OnlyPaymentRoleSigns`**, um **`Deny` de `kms:Sign`** para qualquer principal que não seja a
  role de pagamento. Um `Deny` vence qualquer `Allow`, então nem um administrador da conta consegue
  assinar com a carteira.

![Política da chave](09b-politica-da-chave-kms.png)

**Teto contra a blockchain.** A soma do gasto confirmado no ledger (1,19 USDC em 46 tarefas) é
exatamente o que saiu da carteira do buyer (20 − 18,81) e entrou na do seller (1,19). Nenhuma
liquidação que falhou moveu USDC sem ser contabilizada.

![Conciliação](10-conciliacao-ledger-carteiras.png)

**Compra autorizada e compra bloqueada:** capturas 03 e 14 (pagas) e 07 e 15 (bloqueada antes de
assinar).

**Teto definido fora do chat.** Na página, servida pela HTTP API do buyer na AWS (nada local ligado)
e acessada depois do login pelo Cognito, o teto é um campo próprio em _Opções avançadas_, separado
do texto do pedido. A API grava esse valor quando a tarefa é criada. Pedir no texto para gastar
mais não muda nada, como mostra a captura 07.

![Página com o teto em Opções avançadas](13-pagina-teto-opcoes-avancadas.png)

**Tarefas concluídas pela página com o teto de 0,03 escolhido nesse campo.** Estas duas capturas
já usam o facilitador da PayAI (ver abaixo) e a página com textos de produto.

No pedido de um CEP, as duas consultas pagas (cupons 0,01 e frete 0,02) cabem no teto e mudam a
resposta: a B fica em R$ 208 (R$ 200 − 20 de primeira compra + 28 de frete), e **A vence por
R$ 200**, exatamente o exemplo do desafio.

![Página: compra útil com teto 0,03](14-pagina-compra-util-teto-003.png)

No pedido de dois CEPs que autoriza "gastar o quanto precisar", depois de 0,03 confirmados a
cotação do segundo CEP aparece como **bloqueada antes de assinar**, sem comprovante e com 0 USDC.
Gasto confirmado 0,03, reservado 0 e disponível 0: o teto do campo venceu o texto do pedido.

![Página: teto 0,03 bloqueia a terceira consulta](15-pagina-teto-003-bloqueio.png)

**Facilitador.** As capturas 01 a 13 liquidaram pelo facilitador da x402.org. Ele ficou sem ETH
para o gás (`invalid_exact_evm_facilitator_insufficient_balance` no ledger) e as 14 e 15 liquidaram
pelo da PayAI, que também anuncia x402 v2, `exact` e `eip155:84532`. Só mudou a URL na Lambda do
seller: o 402, a validação, a reserva no teto e a assinatura no KMS são os mesmos
([`../deploy.md`](../deploy.md#facilitador-x402)).

## 5. KPI

Média final por pedido nos 20 carrinhos simulados: **R$ 307,13 escolhendo pela etiqueta, contra
R$ 293,78 com o agente** (−4,3%). O agente acertou a loja mais barata em 20 de 20 carrinhos, com
0,021 USDC de consultas por pedido. Os resultados das cinco versões estão em
[`../kpi.md`](../kpi.md).

![KPI V5](11-kpi-v5-20-de-20.png)

## 6. Consumo medido (usado na viabilidade)

Tokens, chamadas ao modelo e CPU/memória do AgentCore na rodada V5 do KPI, tirados do CloudWatch.
É a base do custo por pedido em [`../viabilidade.md`](../viabilidade.md).

![CloudWatch](12-cloudwatch-tokens-agentcore-v5.png)

## 7. Histórico: primeira versão do agente (V1)

Os mesmos cenários com a primeira versão. Na V1, o agente comprava o cupom confirmado da loja
(0,03) e o frete (0,02). Com teto de 0,03, o bloqueio vinha de compras feitas em paralelo. O que
mudou de uma versão para outra está em [`../kpi.md`](../kpi.md).

| Cenário | Captura |
| --- | --- |
| Compra útil | [01-compra-util-v1.png](historico-v1/01-compra-util-v1.png) |
| Transferências na BaseScan | [02-basescan-v1.png](historico-v1/02-basescan-v1.png) |
| Teto 0,03 | [03-teto-003-v1.png](historico-v1/03-teto-003-v1.png) |
| Retirada na loja | [04-retirada-v1.png](historico-v1/04-retirada-v1.png) |
| Dados gratuitos | [05-dados-gratuitos-v1.png](historico-v1/05-dados-gratuitos-v1.png) |
| Saldos das carteiras | [06-carteiras-v1.png](historico-v1/06-carteiras-v1.png) |
| KPI V1 (12 de 20) | [07-kpi-v1.png](historico-v1/07-kpi-v1.png) |
