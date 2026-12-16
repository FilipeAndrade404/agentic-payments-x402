# Instruções para agentes de código

Este arquivo vale para qualquer agente que escreva código neste repositório (Claude Code, Codex,
Copilot e outros). `CLAUDE.md` só importa este arquivo.

## O projeto

Agente de pagamentos com **x402** na AWS. Dois lados da compra:

- **Seller:** API com três rotas pagas (trilha Compras), protegidas por x402 v2 na **Base Sepolia**.
  Cada rota responde HTTP 402 com o preço e só entrega o dado depois de um pagamento válido.
  As ofertas (preço, cobertura, atualização) são públicas e não exigem login.
- **Buyer:** agente Strands no Amazon Bedrock AgentCore Runtime que decide se vale a pena comprar
  uma informação, paga com uma carteira de teste e responde com o resultado e o total gasto.

## Estrutura

```
infra/      CDK em TypeScript (+ cdk-nag): seller, carteira (KMS), agente (AgentCore) e buyer (Cognito)
seller/     API x402 do seller (Hono + @x402/hono) na AWS Lambda; dados fictícios em src/catalog.ts
            e os 20 carrinhos do KPI em kpi/carrinhos.json
wallet/     Lambda de pagamento do buyer: valida o 402, reserva no teto (DynamoDB) e assina no KMS
api/        API do buyer (Hono): cria tarefas com o teto; toda rota exige token de acesso do Cognito
agent/      agente Strands (Python 3.13, uv) para o AgentCore Runtime: decide o que comprar;
            comparison.py faz as contas de graça com o que já foi comprado
frontend/   página do buyer (TypeScript + Vite), servida pela HTTP API do buyer; login pelo Cognito managed login
cli/        CLI do buyer (Node): mesmo login (callback em localhost:8787), teto por --teto, kpi
.semgrep/   regras Semgrep do projeto, cada uma com fixture de teste
.github/    workflows, Dependabot, ruleset, CODEOWNERS, template de PR
scripts/    aplicar o ruleset, testar as regras do Semgrep, viabilidade.py (tabelas da viabilidade)
docs/       deploy.md (deploy manual), evidencias.md + evidencias/ (roteiro e capturas),
            kpi.md + kpi/ (resultados), viabilidade.md, pipeline.md (onde cada boa prática vive)
```

## Antes de abrir um PR

```bash
(cd seller && npm ci && npm run check)  # format, lint, tipos, testes (>= 80%), build da Lambda
(cd wallet && npm ci && npm run check)  # idem
(cd api && npm ci && npm run check)     # idem
(cd frontend && npm ci && npm run check)  # idem
(cd cli && npm ci && npm run check)       # idem
(cd agent && uv sync --locked && uv run ruff format --check . && uv run ruff check . && uv run pytest)
(cd infra && npm ci && npm run check)   # format, lint, tipos, testes (>= 80%), synth + cdk-nag
uvx pre-commit run --all-files
uvx semgrep scan --metrics=off --config p/default --config .semgrep/ --error
PATH="$PATH" sh scripts/test-semgrep-rules.sh   # precisa do semgrep no PATH
```

## Regras que não podem ser quebradas

1. **Chave privada nunca sai do KMS.** A carteira é uma chave `ECC_SECG_P256K1` no AWS KMS e só
   a role de pagamento tem `kms:Sign`. Nunca leia chave privada, mnemônico ou seed de variável de
   ambiente, arquivo, prompt ou log, e nunca crie conta local (`privateKeyToAccount`,
   `Account.from_key`). O Semgrep bloqueia isso.
2. **Só o backend controla o teto de gasto.** Mensagens do chat e argumentos do modelo nunca
   alteram o teto. Antes de assinar, valide rede, ativo, destinatário e valor contra o saldo
   disponível (teto − gastos confirmados − reservas pendentes).
3. **Menor privilégio.** Nada de `"Action": "*"`, `"Resource": "*"` ou política gerenciada ampla.
   Exceção só no código, com motivo: `Validations.of(...).acknowledge({ id, reason })` para o
   cdk-nag e `// nosemgrep: <rule-id>` com comentário para o Semgrep.
4. **Acesso:** Cognito com cadastro público desabilitado (só convite). Toda rota do buyer que inicia
   tarefa, configura o teto ou aciona o buyer valida o **token de acesso**. As rotas x402 do seller
   não usam Cognito.
5. **Deploy é manual**, pelo terminal (`cdk deploy`). É proibido deploy por CI/CD, inclusive por
   botão ou aprovação manual. Os workflows servem só para lint, testes e build.
6. **Dados de negócio são fictícios** e os pagamentos acontecem só na Base Sepolia (USDC de teste).

## Como trabalhar

- PRs pequenos, um assunto por PR. Título em Conventional Commits (`feat(seller): ...`).
- Escopos aceitos: `infra`, `seller`, `buyer`, `agent`, `frontend`, `wallet`, `ci`, `deps`, `docs`.
- Toda mudança de regra de negócio vem com teste. Um teste que prova que o portão bloqueia
  (como `nag.test.ts`) vale mais que um que só prova que passa.
- Dependência nova: versão exata, lockfile commitado, sem scripts de instalação e publicada há pelo
  menos 7 dias (`.npmrc` de cada pacote; exige npm 11.10+ para valer).
- Login: só pelo Cognito managed login (código + PKCE). O app nunca recebe senha e envia à API só o
  token de acesso. Não habilite fluxos de senha no client (`ExplicitAuthFlows` = só refresh).
- Teto: só `api/` cria a tarefa, e o teto é gravado nesse momento. Nenhuma role pode alterá-lo
  depois (a da API não tem `UpdateItem`; a da carteira só move valores entre saldo e reservas).
- Agente: cada ferramenta que fala com o seller é uma rota fixa dele (as grátis `ver_ofertas` e
  `ver_vitrine`, e as três pagas). A única outra é `comparar_lojas`, local e grátis
  (`agent/comparison.py`): só faz as contas com o que já foi comprado e nunca chama a carteira. O
  `taskId` vem do payload do backend e fica preso no `WalletClient`; nenhuma ferramenta recebe
  tarefa, caminho, preço, teto ou destinatário do modelo (`agent/tests/test_shopping_tools.py`
  verifica os schemas). O modelo também não vê o teto nem o saldo: quem bloqueia é a carteira.
- Pagamento do buyer: só `wallet/` assina. A ordem é fixa: ler o 402, validar contra a config,
  reservar no teto e só então assinar (`wallet/src/pay.ts`). Não crie outro caminho até o KMS.
- Rotas pagas do seller: preço, descrição, cobertura e atualização vivem só em
  `seller/src/offers.ts`, que alimenta o HTTP 402 e a vitrine grátis `GET /ofertas`.
- Não altere workflows, regras do Semgrep, ruleset ou este arquivo sem explicar o porquê no PR:
  eles exigem aprovação do dono em `CODEOWNERS`.
