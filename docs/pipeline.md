# A pipeline é a arquitetura: onde cada camada vive neste repositório

Mapa entre as práticas do workshop *"Boas práticas de desenvolvimento em 2026: a pipeline é a
arquitetura"* e os arquivos deste repositório.

> Se não está na pipeline, não é boa prática: é intenção.

| Camada                       | O que garante                                          | Onde está                                                                                      |
| ---------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| 1 · Local                    | formatação, lint, tipos, segredos e mensagem antes do push | [`.pre-commit-config.yaml`](../.pre-commit-config.yaml)                                     |
| 2 · Portão do PR             | lint, tipos, testes + cobertura, synth                 | [`pr.yml`](../.github/workflows/pr.yml) jobs `quality` e `infra`                               |
| 2 · Título do PR             | Conventional Commits                                   | [`pr-hygiene.yml`](../.github/workflows/pr-hygiene.yml) job `pr-title`                         |
| 2 · Tamanho do PR            | label `size/*`, só aviso                               | [`pr-hygiene.yml`](../.github/workflows/pr-hygiene.yml) job `pr-size`                          |
| 2 · Regras de merge          | checks obrigatórios, 1 aprovação, CODEOWNERS, só squash | [`rulesets/main.json`](../.github/rulesets/main.json), [`CODEOWNERS`](../.github/CODEOWNERS) |
| 3A · Dependências            | PRs agrupados, cooldown, sem scripts de instalação     | [`dependabot.yml`](../.github/dependabot.yml), [`infra/.npmrc`](../infra/.npmrc), job `dependency-review` |
| 3B · cdk-nag                 | segurança da infra no synth                            | [`infra/bin/app.ts`](../infra/bin/app.ts), [`infra/test/nag.test.ts`](../infra/test/nag.test.ts) |
| 3C · SAST                    | Semgrep em todo PR (+ teste das regras), CodeQL        | job `semgrep`, [`.semgrep/`](../.semgrep/), [`codeql.yml`](../.github/workflows/codeql.yml)   |
| 3C · Segredos                | gitleaks local e na CI; chave da carteira só no KMS    | pre-commit `gitleaks`, job `secrets`, regra [`wallet-keys`](../.semgrep/wallet-keys.yml)      |
| CI como superfície de ataque | actions por SHA, permissões mínimas, sem injeção       | job `workflows` (zizmor), `permissions:` em cada workflow                                      |
| 4 · Review                   | humano hoje; agente depois                             | [`pull_request_template.md`](../.github/pull_request_template.md), [`AGENTS.md`](../AGENTS.md) |
| 5 · Deploy                   | **manual**, pelo terminal (`cdk deploy`)               | O desafio proíbe deploy por CI/CD. A pipeline só faz lint, testes e build.                     |

## Checks obrigatórios

Os nomes abaixo são os `context` exigidos pelo ruleset. Renomear um job quebra o merge: mude os dois
juntos.

| Check               | Ferramenta                                                                            | Bloqueia?             |
| ------------------- | ------------------------------------------------------------------------------------- | --------------------- |
| `quality`           | Prettier · ESLint (`strictTypeChecked`) · `tsc --noEmit` · Vitest com cobertura ≥ 80%, em `infra/`, `seller/`, `wallet/`, `api/`, `frontend/` e `cli/`; Ruff (lint + format) e pytest com cobertura ≥ 80% em `agent/` | Sim |
| `infra`             | build do seller, da carteira, da API, do frontend e do agente + `cdk synth` com cdk-nag `AwsSolutionsChecks`                        | Sim                   |
| `semgrep`           | `p/default` + regras de `.semgrep/` + teste das regras próprias                       | Só severidade `ERROR` |
| `secrets`           | gitleaks no histórico                                                                 | Sim                   |
| `workflows`         | zizmor                                                                                | Sim                   |
| `dependency-review` | dependência nova com vulnerabilidade                                                  | Só `high` ou acima    |
| `pr-title`          | Conventional Commits                                                                  | Sim                   |
| `pr-size`           | label de tamanho                                                                      | Não, só aviso         |
| `codeql (...)`      | CodeQL `security-extended`                                                            | Ainda não             |

## Regras próprias do Semgrep

| Regra                                 | O que bloqueia                                                        |
| ------------------------------------- | --------------------------------------------------------------------- |
| `cdk-iam-wildcard-resource`           | `PolicyStatement` de identidade com `resources: ['*']`                |
| `cdk-iam-wildcard-action`             | `PolicyStatement` com ação `'*'` ou `'servico:*'`                     |
| `wallet-private-key-from-env` (TS/Py) | chave privada, mnemônico ou seed lidos de variável de ambiente        |
| `wallet-local-signer` (TS/Py)         | conta criada de chave local (`privateKeyToAccount`, `Account.from_key`) |

Cada arquivo `.semgrep/<nome>.yml` tem fixtures `.semgrep/<nome>.ts` e/ou `.py`, com linhas
`ruleid:` (deve achar) e `ok:` (não deve achar). Rode `sh scripts/test-semgrep-rules.sh`.

## Exceções: sempre no código, sempre com motivo

- **cdk-nag** (v3): `Validations.of(construct).acknowledge({ id: 'AwsSolutions-IAM5[Resource::...]', reason })`.
  Prefira o ID granular (`RuleId[FindingId]`): o ID base suprime todos os achados da regra no construct.
  Exemplo real: `AwsSolutions-APIG4` (API sem autorizador) em
  [`seller-stack.ts`](../infra/lib/seller-stack.ts): as rotas do seller são públicas por exigência do
  desafio, e o pagamento x402 é o controle de acesso. E `AwsSolutions-COG2` (MFA) e
  `AwsSolutions-COG8` (plano Plus do Cognito) em [`buyer-stack.ts`](../infra/lib/buyer-stack.ts):
  pool de teste só por convite, sem dinheiro real; a senha forte e o cadastro fechado ficam no lugar.
  E `AwsSolutions-IAM5` granular em [`agent-stack.ts`](../infra/lib/agent-stack.ts): o log group do
  AgentCore tem um id gerado na criação, então a role aponta para o prefixo do projeto.
  Em [`frontend-hosting.ts`](../infra/lib/frontend-hosting.ts): `CFR1` (sem bloqueio por país),
  `CFR2` (sem WAF, que é pago; a API exige token e tem throttling), `CFR4` (certificado padrão do
  CloudFront), `S1` no bucket que recebe os logs, `L1` no handler gerenciado do `BucketDeployment` e
  `IAM5` só nos objetos do site (a política gerada, com curingas, é trocada pelas chamadas exatas).
- **Semgrep**: `// nosemgrep: <rule-id>` na linha em que o achado começa, com um comentário explicando o
  porquê. A regra `cdk-iam-wildcard-resource` já ignora políticas de recurso (com `principals`),
  como a política da chave KMS em [`wallet-stack.ts`](../infra/lib/wallet-stack.ts), onde
  `resources: ['*']` significa "esta chave".
- **zizmor**: `# zizmor: ignore[<audit>]` com justificativa na mesma linha do achado.

Toda exceção passa por review; `CODEOWNERS` exige dono para `.github/`, `.semgrep/`, `scripts/`,
`infra/` e `AGENTS.md`.

## Supply chain

- Lockfile commitado, `npm ci --ignore-scripts` e `uv sync --locked` na CI.
- `.npmrc` de [`infra/`](../infra/.npmrc), [`seller/`](../seller/.npmrc) e [`wallet/`](../wallet/.npmrc) e [`api/`](../api/.npmrc): versões exatas, sem scripts
  de instalação e `min-release-age=7` para não resolver versões publicadas há menos de 7 dias (igual ao
  cooldown do Dependabot). Só o npm 11.10+ respeita essa opção: use-o ao instalar ou atualizar.
- Python ([`agent/pyproject.toml`](../agent/pyproject.toml)): versões exatas, `uv.lock` com hashes e
  `exclude-newer = "7 days"`, o equivalente ao `min-release-age`. O pacote do AgentCore instala só wheels
  e exige os hashes do lock (`build.py`).
- Dependabot: CDK + cdk-nag num grupo só, minor/patch agrupados por semana, cooldown de 7 dias
  (14 para major). Security updates não esperam.
- Actions fixadas por SHA (com a tag em comentário, que o Dependabot atualiza), imagem do Semgrep fixada
  por digest.

## Ativando no GitHub (uma vez)

1. Aplicar o ruleset: `./scripts/apply-ruleset.sh` (precisa do `gh` com permissão de admin; rode depois
   de o primeiro PR executar os checks).
2. Settings → Code security: ligar **Dependabot alerts**, **Dependabot security updates**,
   **Secret scanning** e **Push protection**.
3. Settings → General → Pull Requests: permitir só **squash merge** (o título do PR vira a mensagem do
   commit).

O ruleset dá bypass a admins só via PR (`bypass_mode: pull_request`), para um mantenedor sozinho
conseguir fazer merge. Com mais pessoas no time, remova o bypass.
