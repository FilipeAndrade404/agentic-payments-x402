# Deploy manual e primeiro uso

Roteiro a partir de um **clone limpo**, pelo terminal. Não existe deploy por CI/CD: os workflows só
rodam lint, testes e build, e é proibido publicar por eles, inclusive por botão ou aprovação manual.

Os comandos estão em **PowerShell** (Windows). No bash, troque `$env:NOME = "valor"` por
`export NOME=valor` e a crase de continuação de linha por `\`.

## 1. Pré-requisitos

| Ferramenta     | Versão                      | Para quê                                   |
| -------------- | --------------------------- | ------------------------------------------ |
| Node.js        | 24 (`.nvmrc`)               | build das Lambdas, frontend, CLI e CDK     |
| npm            | 11.10 ou mais novo          | respeitar o `min-release-age=7` dos `.npmrc` |
| uv             | 0.11 ou mais novo           | agente Python (instala o Python 3.13 sozinho) |
| AWS CLI v2     | qualquer recente            | perfil, convite do usuário e conferências  |

Conta AWS com um perfil configurado (`aws configure sso` ou chaves de um usuário IAM) na região
**us-east-1**. O agente usa o perfil de inferência `us.` do Claude Haiku 4.5, que roteia para
us-east-1, us-east-2 e us-west-2.

```powershell
$env:AWS_PROFILE = "seu-perfil"
$env:AWS_REGION = "us-east-1"
aws sts get-caller-identity          # confere conta e credenciais
npm install -g npm@11                 # se `npm -v` for menor que 11.10
```

**Acesso ao modelo.** No console do Amazon Bedrock (us-east-1), abra o _Model catalog_, escolha
**Claude Haiku 4.5** e, se pedir, preencha o formulário de primeiro uso da Anthropic. Sem isso o
agente recebe `AccessDeniedException` ao chamar o modelo.

## 2. Build

Cada pacote tem o próprio lockfile. Rode da raiz do repositório:

```powershell
foreach ($p in "seller", "wallet", "api", "frontend", "cli") {
  Push-Location $p; npm ci; npm run build; Pop-Location
}
Push-Location agent; uv run --locked python build.py; Pop-Location   # gera agent/dist/agent.zip
Push-Location infra; npm ci; npm run synth; Pop-Location              # synth + cdk-nag, sem publicar
```

O `synth` falha se o cdk-nag encontrar algo sem justificativa: é o mesmo portão da CI.

### Facilitador x402

O seller usa um facilitador externo (o PDF permite) para verificar e liquidar os pagamentos na Base
Sepolia. O padrão em `infra/cdk.json` (`x402FacilitatorUrl`) é o público e gratuito da **PayAI**
(`https://facilitator.payai.network`), que anuncia `x402Version 2`, esquema `exact` e rede
`eip155:84532` em `GET /supported`. O da x402.org (`https://x402.org/facilitator`) também serve,
mas ficou sem ETH para o gás durante a demo e as liquidações falharam
(`invalid_exact_evm_facilitator_insufficient_balance`).

Trocar o facilitador não muda código nem a carteira: é só a variável `X402_FACILITATOR_URL` da
Lambda do seller. Antes, confira se o novo anuncia a nossa rede e versão:

```powershell
Invoke-RestMethod https://facilitator.payai.network/supported | ConvertTo-Json -Depth 6

# exemplo: voltar para o da x402.org só no seller, sem mudar o cdk.json
npx cdk deploy agentic-payments-x402-seller --exclusively -c x402FacilitatorUrl=https://x402.org/facilitator
```

## 3. Deploy

O CDK precisa de bootstrap uma vez por conta e região (o do Desafio 1 foi removido):

```powershell
cd infra
npx cdk bootstrap
npx cdk deploy --all --outputs-file cdk-outputs.json
```

São cinco stacks, nesta ordem: `seller`, `wallet`, `agent`, `buyer` (o CDK resolve as
dependências). O `cdk-outputs.json` fica fora do Git e guarda as saídas usadas abaixo:

| Saída                                 | O que é                                              |
| ------------------------------------- | ---------------------------------------------------- |
| `agentic-payments-x402-seller.SellerApiUrl` | API x402 do seller (rotas pagas e ofertas grátis) |
| `agentic-payments-x402-buyer.FrontendUrl`   | o app: página, `/config.json` e `/tarefas` (URL da HTTP API) |
| `agentic-payments-x402-buyer.UserPoolId`    | user pool do Cognito, para convidar usuários     |
| `agentic-payments-x402-buyer.BuyerApiUrl`   | a mesma HTTP API, sem a barra final            |
| `agentic-payments-x402-agent.AgentRuntimeArn` | o agente no AgentCore                          |

> **Custo enquanto existir:** duas chaves KMS assimétricas, cerca de US$ 1 por mês cada. O resto
> (Lambda, HTTP API, DynamoDB sob demanda, Cognito Essentials, AgentCore e Bedrock) cobra por uso e fica em centavos no volume do desafio.

## 4. Convidar um usuário

O cadastro público é desligado; só um admin cria usuários. O Cognito manda por e-mail uma senha
temporária, trocada no primeiro login.

```powershell
$pool = "<UserPoolId>"
aws cognito-idp admin-create-user --user-pool-id $pool --username voce@exemplo.com `
  --user-attributes Name=email,Value=voce@exemplo.com Name=email_verified,Value=true `
  --desired-delivery-mediums EMAIL
```

## 5. Abastecer a carteira do buyer

```powershell
cd wallet
npm run wallets      # endereço e saldo USDC de cada carteira KMS (só lê a chave pública)
```

Copie o endereço do **buyer** e peça USDC de teste na [faucet da Circle](https://faucet.circle.com/)
escolhendo **USDC** e **Base Sepolia**. O x402 usa EIP-3009: quem paga o gás é o facilitador, então a
carteira não precisa de ETH. Rode `npm run wallets` de novo para ver o saldo.

## 6. Usar

**Página:** abra o `FrontendUrl`, clique em **Entrar** e faça o login com o convite. Escreva o pedido,
ajuste o teto em **Opções avançadas** e envie.

**CLI:**

```powershell
cd cli
$env:BUYER_APP_URL = "<FrontendUrl>"
npm run buyer -- login
npm run buyer -- tarefa "Onde este fone sai mais barato com entrega? É minha primeira compra na loja B. CEP 01001-000." --teto 0.05
```

Tudo roda na AWS: com a página e a CLI fechadas, uma tarefa criada continua no AgentCore até a
resposta, e `buyer status <id>` (ou a página) mostra o resultado depois.

## 7. Remover tudo

```powershell
cd infra
npx cdk destroy --all
```

As chaves KMS entram em exclusão agendada (7 dias, o mínimo da AWS) e deixam de cobrar. O bucket de
assets do bootstrap (`cdk-hnb659fds-assets-...`) e a stack `CDKToolkit` ficam: apague pelo console
se não for usar mais, como no Desafio 1.
