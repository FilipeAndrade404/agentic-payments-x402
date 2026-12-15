# agentic-payments-x402

Agente de pagamentos com **x402** na AWS · Desafio individual *Agentic Payments com x402*.

Um agente recebe uma tarefa, decide se vale a pena **comprar uma informação** e paga por ela com
uma carteira de teste, dentro de um teto de gasto que só o backend controla. Este repositório tem
os dois lados da compra:

- **Seller:** API com três rotas pagas da trilha **Compras** ("qual loja oferece o menor preço
  final?"), protegidas por x402 v2 na Base Sepolia.
- **Buyer:** agente Strands no Amazon Bedrock AgentCore Runtime, com carteira no AWS KMS.

> Se não está na pipeline, não é boa prática: é intenção.

Antes do agente, este repositório monta os **portões de qualidade** que todo PR precisa passar,
escrito por pessoas ou por agentes. Veja [`docs/pipeline.md`](docs/pipeline.md).

## Estrutura

```
.github/
  workflows/pr.yml          portão do PR: quality, infra (cdk-nag), semgrep, secrets, workflows, dependency-review
  workflows/pr-hygiene.yml  título do PR (Conventional Commits) e label de tamanho
  workflows/codeql.yml      CodeQL (TypeScript e Actions)
  dependabot.yml            npm + GitHub Actions, agrupado e com cooldown
  rulesets/main.json        regras da main como código (aplicar com scripts/apply-ruleset.sh)
  CODEOWNERS
  pull_request_template.md
.semgrep/                   regras Semgrep do projeto (IAM e chave da carteira) + fixtures
.pre-commit-config.yaml     camada local
infra/                      CDK em TypeScript (+ cdk-nag): carteira KMS do buyer, role de pagamento e seller
seller/                     API x402 do seller (Hono + @x402/hono) na AWS Lambda
wallet/                     carteira do buyer: valida o 402, reserva no teto e assina no KMS
api/                        API do buyer: cria a tarefa com o teto (token de acesso do Cognito)
agent/                      agente Strands (Python) para o AgentCore: decide o que comprar
frontend/                   página do buyer: login (Cognito), pedido, Opções avançadas (teto) e resultado
cli/                        CLI do buyer: mesmo login, teto por --teto, teste de acesso sem token
scripts/                    aplicar o ruleset, testar as regras do Semgrep
AGENTS.md                   instruções para agentes de código (CLAUDE.md importa este arquivo)
.env.example                exemplo de configuração com valores fictícios
docs/pipeline.md
```

## Começando

Requisitos: Node 24 (`.nvmrc`) e [uv](https://docs.astral.sh/uv/) para o agente, o pre-commit e o Semgrep.

Use o npm 11.10 ou mais novo (vem com o Node 24 atualizado): só ele respeita o
`min-release-age=7` dos `.npmrc`.

```bash
(cd seller && npm ci && npm run check)   # format, lint, tipos, testes e build da Lambda
(cd wallet && npm ci && npm run check)   # idem, para a Lambda de pagamento do buyer
(cd api && npm ci && npm run check)      # idem, para a API do buyer
(cd frontend && npm ci && npm run check) # idem, para a página do buyer
(cd cli && npm ci && npm run check)      # idem, para a CLI
(cd agent && uv sync && uv run ruff check . && uv run pytest)   # agente (Python)
(cd infra && npm ci && npm run check)    # format, lint, tipos, testes, synth + cdk-nag
uvx pre-commit install                   # hooks de pre-commit e commit-msg
```

Semgrep localmente:

```bash
uvx semgrep scan --metrics=off --config p/default --config .semgrep/
PATH="$(dirname "$(uvx --from semgrep which semgrep)"):$PATH" sh scripts/test-semgrep-rules.sh
```

## Deploy e uso

Manual, pelo terminal. **Não existe deploy por CI/CD** (proibido pelo desafio). O roteiro completo,
de um clone limpo até a primeira compra na Base Sepolia, está em [`docs/deploy.md`](docs/deploy.md):
pré-requisitos, acesso ao modelo no Bedrock, build, `cdk deploy --all`, convite no Cognito, faucet
da Circle para a carteira do buyer, uso pela página e pela CLI, e `cdk destroy --all`.

O roteiro das evidências (402 das três rotas, teste de acesso, compra útil, teto insuficiente, dados
gratuitos e carteira) está em [`docs/evidencias.md`](docs/evidencias.md).

> Cada carteira (buyer e seller) é uma chave KMS assimétrica: cerca de US$ 1 por mês cada,
> enquanto existir. O resto cobra por uso e fica em centavos no volume do desafio.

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
- [ ] Evidências do deploy e README final
