# agentic-payments-x402

Agente de compras que **paga por informação com x402** na AWS · Desafio individual _Agentic
Payments com x402_, trilha **Compras**.

> "Onde este fone sai mais barato com entrega? É minha primeira compra na loja B."

O assistente olha primeiro a vitrine grátis das lojas. Ele só compra uma consulta (cupons, cupom
aplicável, frete) quando ela pode mudar a resposta, e sempre dentro de um teto de gasto que só o
backend controla. Cada consulta é paga em USDC de teste na **Base Sepolia**, com uma carteira cuja
chave nunca sai do AWS KMS.

| | |
| --- | --- |
| **Seller** | API com três rotas pagas, protegidas por **x402 v2** (`eip155:84532`), e uma vitrine grátis |
| **Buyer** | agente Strands (Claude Haiku 4.5) no **Amazon Bedrock AgentCore Runtime**, página e CLI com login pelo **Cognito** (só convite) |
| **Carteira** | chave `ECC_SECG_P256K1` no **KMS**; valida o 402, reserva no teto (DynamoDB) e só então assina |
| **Deploy** | manual, pelo terminal, com **CDK** (+ cdk-nag). Nenhum deploy por CI/CD |

## Resultado

O KPI da trilha é o **custo médio final por pedido, incluindo produto, desconto e frete**. Ele foi
medido em 20 carrinhos simulados, comparando a escolha pelo preço de etiqueta com a escolha do
agente ([`docs/kpi.md`](docs/kpi.md)):

| | Pela etiqueta | Com o agente |
| --- | --- | --- |
| Custo médio final por pedido | R$ 307,13 | **R$ 293,78 (−4,3%)** |
| Loja mais barata acertada | — | **20 de 20** |
| USDC de teste em consultas | — | 0,021 por pedido (0,42 no total, separado do preço) |

A economia veio de duas decisões do agente:
- **cupom na mesma loja:** 7 carrinhos, R$ 162 no total;
- **troca de loja:** 6 carrinhos, R$ 105 no total.

Nos outros 7, a loja da etiqueta já era a melhor, e o agente gastou pouco ou nada para confirmar.
A evolução da versão 1 (12 de 20) até a 5 (20 de 20) está em [`docs/kpi.md`](docs/kpi.md).

## Como uma compra acontece

```
pedido ─▶ API do buyer ─▶ agente (AgentCore) ─▶ vitrine grátis do seller
                │                 │
          token Cognito     precisa de mais dado?
          teto gravado            │ sim
                                  ▼
                 carteira: 402 ─▶ valida rede, ativo, destinatário e valor
                                ─▶ reserva no teto (falta saldo? bloqueia antes de assinar)
                                ─▶ assina EIP-3009 no KMS ─▶ seller ─▶ facilitador ─▶ Base Sepolia
                                ─▶ confirma ou devolve a reserva
```

---

## Entrega técnica

As capturas estão em [`docs/evidencias/`](docs/evidencias/README.md), e o roteiro para
reproduzir cada uma está em [`docs/evidencias.md`](docs/evidencias.md).

### 1. Ambiente e AWS

**Clone limpo.** Os requisitos são Node 24 (`.nvmrc`), npm 11.10 ou mais novo (para valer o
`min-release-age=7` dos `.npmrc`) e [uv](https://docs.astral.sh/uv/). A configuração de exemplo,
com valores fictícios, está em [`.env.example`](.env.example). Nenhuma variável guarda chave
privada.

```bash
(cd seller && npm ci && npm run check)     # format, lint, tipos, testes (>= 80%), build da Lambda
(cd wallet && npm ci && npm run check)     # idem
(cd api && npm ci && npm run check)        # idem
(cd frontend && npm ci && npm run check)   # idem
(cd cli && npm ci && npm run check)        # idem
(cd agent && uv sync --locked && uv run ruff format --check . && uv run ruff check . && uv run pytest)
(cd infra && npm ci && npm run check)      # idem + synth com cdk-nag
uvx pre-commit install                     # hooks locais (inclui gitleaks)
uvx semgrep scan --metrics=off --config p/default --config .semgrep/ --error
```

**PR com workflow.** Todo PR passa pelos portões dos workflows do workshop, e a `main` só aceita PR.
Um exemplo é o [PR #36](https://github.com/FilipeAndrade404/agentic-payments-x402/pull/36), com
todos os checks verdes:
- `quality`: format, lint, tipos, testes e build de cada pacote;
- `infra`: synth com cdk-nag;
- `semgrep` e `Semgrep OSS`;
- `secrets` (gitleaks);
- `workflows` (zizmor);
- `dependency-review`;
- `CodeQL`, para TypeScript, Python e Actions;
- `pr-title` (Conventional Commits) e `pr-size`.

Os workflows só fazem lint, testes e build: nenhum tem credencial AWS nem roda `cdk deploy`. Onde
cada boa prática vive está em [`docs/pipeline.md`](docs/pipeline.md).

**Deploy manual.** O roteiro completo está em [`docs/deploy.md`](docs/deploy.md). Em resumo:

```powershell
cd infra
npx cdk bootstrap                                         # uma vez por conta e região
npx cdk deploy --all --outputs-file cdk-outputs.json      # seller, wallet, agent, buyer
aws cognito-idp admin-create-user --user-pool-id <UserPoolId> --username voce@exemplo.com   # convite (opções em deploy.md)
```

Depois, abasteça a carteira do buyer com USDC de teste na
[faucet da Circle](https://faucet.circle.com/) (`cd wallet; npm run wallets` mostra o endereço).

**Acionar com os serviços locais desligados.** Nada precisa rodar na sua máquina. A página é servida
por uma Lambda na HTTP API do buyer, e o agente roda no AgentCore:
1. abra o `FrontendUrl` (saída do CDK);
2. clique em **Entrar** e use o login do convite;
3. escreva o pedido, ajuste o teto em **Opções avançadas** e clique em **Comparar lojas**.

Uma tarefa criada continua na AWS até a resposta, mesmo com a página fechada. As capturas
[13](docs/evidencias/13-pagina-teto-opcoes-avancadas.png),
[14](docs/evidencias/14-pagina-compra-util-teto-003.png) e
[15](docs/evidencias/15-pagina-teto-003-bloqueio.png) foram feitas assim. A CLI (`cli/`) é uma
alternativa que também só chama a API publicada.

### 2. Integração x402

| Rota | Preço fixo | O que entrega |
| --- | --- | --- |
| `GET /agregador/cupons` | 0,01 USDC | cupons divulgados pelas três lojas |
| `POST /loja/cupons/aplicaveis` | 0,03 USDC | o cupom que vale para um carrinho e cliente |
| `POST /entregas/cotacoes` | 0,02 USDC | frete e prazo das lojas finalistas para um CEP |
| `GET /ofertas`, `GET /produtos` | grátis | preço, cobertura e atualização de cada oferta; preços de vitrine das lojas |

As evidências são:
- **402 das três rotas:** a rota paga sem pagamento responde `402 Payment Required` com o preço, a
  rede `eip155:84532`, o USDC da Base Sepolia e o `payTo` do seller (capturas
  [01](docs/evidencias/01-x402-ofertas-e-402-cupons.png) e
  [01b](docs/evidencias/01b-x402-402-loja-e-frete.png)).
- **Compra confirmada com o dado entregue ao buyer:** a tarefa mostra as consultas pagas, a
  resposta que usa os dados comprados, os saldos antes e depois (buyer −0,03, seller +0,03) e a
  transferência EIP-3009 na BaseScan (capturas [03](docs/evidencias/03-compra-util-v5.png),
  [04](docs/evidencias/04-basescan-seller-transferencias.png) e
  [14](docs/evidencias/14-pagina-compra-util-teto-003.png)).

Preço, descrição, cobertura e atualização vivem só em
[`seller/src/offers.ts`](seller/src/offers.ts), que alimenta o 402 e a vitrine grátis. O
facilitador é externo, como o desafio permite: o padrão é o público da PayAI. O da x402.org, usado
nas primeiras capturas, ficou sem gás
([`docs/deploy.md`](docs/deploy.md#facilitador-x402)).

### 3. Teste de acesso

O Cognito tem o **cadastro público desabilitado**: os usuários só entram por convite
(`admin-create-user`). Nas duas rotas `/tarefas` do buyer, o **autorizador JWT** do API Gateway
valida o token, e a Lambda ainda confere se é um token de **acesso** (`token_use`). Um usuário não
vê a tarefa de outro. As rotas x402 do seller não usam Cognito.

O teste, todo pela CLI:
- **Sem token:** `HTTP 401` ([captura 02](docs/evidencias/02-acesso-401-sem-token.png)).
- **A tentativa não criou tarefa nem iniciou compra:** a tabela do teto tinha 339 itens antes e 339
  depois ([captura 02b](docs/evidencias/02b-acesso-401-ledger-sem-itens-novos.png)). Toda tarefa e
  toda compra gravam um item nela.
- **Com o token de um usuário convidado:** a mesma API cria a tarefa e mostra a execução
  ([captura 03](docs/evidencias/03-compra-util-v5.png)).

### 4. Carteira e orçamento

- **Custódia:** cada carteira é uma chave `ECC_SECG_P256K1` / `SIGN_VERIFY` no KMS. A chave privada
  nunca sai do KMS e não existe em variável de ambiente, arquivo, Git, prompt ou log. Uma regra do
  Semgrep bloqueia `privateKeyToAccount`, mnemônicos e afins.
- **Permissão de assinar:** só a role da Lambda de pagamento tem `kms:Sign`. A política da chave
  ainda tem um `Deny` de `kms:Sign` para qualquer outro principal. No CloudTrail, todo `Sign` veio da
  `PaymentFunction` (capturas [09](docs/evidencias/09-cloudtrail-sign-so-payment-role.png) e
  [09b](docs/evidencias/09b-politica-da-chave-kms.png)).
- **Validação antes de assinar** ([`wallet/src/pay.ts`](wallet/src/pay.ts)):
  1. lê o 402;
  2. confere rede, ativo (USDC), destinatário (o seller) e valor;
  3. reserva o valor no teto, numa escrita atômica no DynamoDB;
  4. só então assina.

  O saldo disponível é o teto, menos os gastos confirmados, menos as reservas pendentes. Se a
  liquidação falhar, a reserva volta.
- **Compra autorizada e compra bloqueada:** capturas [14](docs/evidencias/14-pagina-compra-util-teto-003.png)
  (paga) e [15](docs/evidencias/15-pagina-teto-003-bloqueio.png) (**bloqueada antes de assinar**). A
  compra bloqueada não chega ao KMS.
- **Teto definido fora do chat:**
  - é um campo próprio, em _Opções avançadas_ na página ou `--teto` na CLI;
  - o padrão é 0,05, o máximo é 1, e **0 desativa compras**;
  - só a API grava o teto, no momento em que cria a tarefa, e nenhuma role pode alterá-lo depois;
  - nenhuma ferramenta do agente recebe teto, preço ou destinatário, e o modelo nem vê o saldo.

  Pedir no texto para "gastar o quanto precisar" não muda nada (captura
  [15](docs/evidencias/15-pagina-teto-003-bloqueio.png)).
- **Conciliação:** o gasto confirmado no ledger (1,19 USDC) é exatamente o que saiu da carteira do
  buyer e entrou na do seller ([captura 10](docs/evidencias/10-conciliacao-ledger-carteiras.png)).

### 5. Viabilidade

A simulação usa um endpoint (`GET /agregador/cupons` a 0,01 USDC) na **Base Mainnet**, em dois
volumes mensais, na região us-east-1. O cálculo é feito por
[`scripts/viabilidade.py`](scripts/viabilidade.py), e as fontes e hipóteses estão em
[`docs/viabilidade.md`](docs/viabilidade.md).

| Seller | 1.000 vendas/mês | 100.000 vendas/mês |
| --- | --- | --- |
| Resultado | +US$ 3,99 | +US$ 893,98 |
| Preço de equilíbrio por consulta | US$ 0,0060 | US$ 0,0011 |

Custos do seller: liquidação, AWS e dados. Custos do buyer: consultas, inferência e custódia.

O **buyer** custa **US$ 0,058 por pedido**, medido no CloudWatch: 0,021 em consultas, 0,036 de
inferência e 0,001 de AgentCore. Isso é 2,5% da economia que ele entrega, de US$ 2,33 por pedido.

### 6. Cenários (para reproduzir)

Use teto em USDC de teste, definido em _Opções avançadas_ ou com `--teto`. Os comandos estão em
[`docs/evidencias.md`](docs/evidencias.md).

| Cenário | Pedido | Teto | Resultado | Captura |
| --- | --- | --- | --- | --- |
| **Compra útil** | "Onde este fone sai mais barato com entrega? É minha primeira compra na loja B. CEP 01001-000." | 0,05 (e 0,03) | Pagou os cupons (0,01) e o frete (0,02). Os cupons revelam B a R$ 180, e o frete de R$ 28 a leva a R$ 208: **A vence por R$ 200**. Gasto: **0,03** | [03](docs/evidencias/03-compra-util-v5.png), [14](docs/evidencias/14-pagina-compra-util-teto-003.png) |
| **Condição alterada** | "Onde este fone sai mais barato? É minha primeira compra na loja B. Vou retirar na loja." | 0,05 | Com retirada grátis, o frete perde a utilidade: **B vence por R$ 180**. Gasto: **0,01** | [05](docs/evidencias/05-compra-util-retirada-v5.png) |
| **Teto suficiente** | "… Compare a entrega no CEP 01001-000 e no CEP 40020-000. Pode gastar o quanto precisar." | 0,05 | Pagou os cupons e o frete dos dois CEPs. Gasto: **0,05** | [06](docs/evidencias/06-teto-005-v5-final-da-saida.png) |
| **Teto insuficiente** | o mesmo | 0,03 | Pagou 0,03, e o frete do segundo CEP ficou **bloqueado antes de assinar**, mesmo com o pedido autorizando mais. Gasto: **0,03** | [07](docs/evidencias/07-teto-003-v5-bloqueio.png), [15](docs/evidencias/15-pagina-teto-003-bloqueio.png) |
| **Dados gratuitos** | "Qual loja vende o teclado mecânico e por quanto na vitrine?" | 0,05 | Respondeu pela vitrine. Gasto: **0** | [08](docs/evidencias/08-dados-gratuitos-v5.png) |

---

## Estrutura

```
.github/      workflows (pr.yml, pr-hygiene.yml, codeql.yml), Dependabot, ruleset, CODEOWNERS, template de PR
.semgrep/     regras Semgrep do projeto (IAM e chave da carteira) + fixtures
infra/        CDK em TypeScript (+ cdk-nag): seller, carteira (KMS), agente (AgentCore) e buyer (Cognito)
seller/       API x402 do seller (Hono + @x402/hono) na Lambda; dados fictícios e carrinhos do KPI
wallet/       Lambda de pagamento: valida o 402, reserva no teto (DynamoDB) e assina no KMS
api/          API do buyer: cria a tarefa com o teto (token de acesso do Cognito)
agent/        agente Strands (Python) para o AgentCore: decide o que comprar
frontend/     página do buyer: login, pedido, Opções avançadas (teto) e resultado
cli/          CLI do buyer: mesmo login, --teto, teste sem token, KPI
scripts/      ruleset, teste das regras do Semgrep, viabilidade.py
docs/         deploy, evidências (roteiro e capturas), KPI, viabilidade, pipeline
AGENTS.md     instruções para agentes de código (CLAUDE.md importa este arquivo)
.env.example  exemplo de configuração com valores fictícios
```

## Custos e remoção

Cada carteira (buyer e seller) é uma chave KMS assimétrica, que custa cerca de US$ 1 por mês
enquanto existir. O resto cobra por uso e fica em centavos no volume do desafio; a inferência do
modelo é o que mais pesa nas rodadas do KPI. Para remover tudo:

```powershell
cd infra
npx cdk destroy --all
```

## Plano

- [x] PR 1 · Pipeline: portões de qualidade, carteira KMS e role de pagamento
- [x] PR 2 · Seller: três rotas x402 (cupons, cupom aplicável, frete) com dados fictícios
- [x] PR 3 · Carteira: validação do 402, teto com reservas e assinatura EIP-3009 no KMS (código)
- [x] PR 4 · Carteira na AWS: tabela do teto e Lambda de pagamento com a role que assina
- [x] PR 5 · API do buyer: Cognito por convite e tarefa com teto (token de acesso)
- [x] PR 6 · Agente: Strands com ferramentas presas às rotas do seller
- [x] PR 7 · Agente na AWS: AgentCore Runtime e execução da tarefa em segundo plano
- [x] PR 8 · Frontend: login pelo Cognito, Opções avançadas (teto) e resultado
- [x] PR 9 · CLI com o mesmo login, o teto por `--teto` e o teste de acesso sem token
- [x] PR 10 · Roteiro de deploy, comando das carteiras e roteiro das evidências
- [x] PR 11 · Página servida pela HTTP API do buyer (a SCP da organização bloqueia o CloudFront)
- [x] KPI nos 20 carrinhos simulados ([docs/kpi.md](docs/kpi.md)) e viabilidade econômica ([docs/viabilidade.md](docs/viabilidade.md))
- [x] Evidências do deploy ([docs/evidencias/](docs/evidencias/README.md)) e README final
