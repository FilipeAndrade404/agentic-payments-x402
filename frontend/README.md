# frontend

A página do buyer: login, pedido, **Opções avançadas** com o teto da tarefa e o resultado (status,
resposta, consultas pagas e total gasto). TypeScript sem framework, buildado com Vite.

## Login

Pelo **Cognito managed login** (código de autorização + PKCE). A página redireciona para o Cognito,
que pede e-mail e senha e, no primeiro acesso de um convidado, a troca da senha temporária. O app
nunca vê a senha: recebe um código, troca pelo **token de acesso** e envia esse token à API.

## Teto

O campo fica em **Opções avançadas** (padrão 0,05 USDC; 0 desativa compras; máximo 1). A página
confere o formato antes de enviar, mas quem decide é a API, que valida de novo e grava o teto na
criação da tarefa. Pedir no texto para gastar mais não muda nada.

## Na AWS

Na **mesma HTTP API do buyer**: uma Lambda pequena ([`server/site.ts`](server/site.ts)) responde
`GET /`, `/assets/*` e `/config.json`, e as rotas `/tarefas` seguem para a API com o autorizador JWT.
Página e API têm a mesma origem https, sem CORS. O `config.json` (domínio de login e client id) sai
das variáveis da Lambda, definidas pelo CDK. Cada resposta leva cabeçalhos de segurança, com uma
Content-Security-Policy estrita (só scripts próprios; conexões só com a própria origem e o login).

Por que não S3 + CloudFront: a política da organização AWS (SCP) do programa bloqueia o CloudFront.

`npm run build` gera `dist/` (a página) e `dist-lambda/` (a Lambda com a página dentro), que é o que o
CDK publica.

## Local

```bash
npm ci
npm run check                     # format, lint, tipos, testes (cobertura >= 80%) e build
# Desenvolvimento contra a API já publicada (precisa de public/config.json, ignorado pelo Git):
BUYER_API_URL=https://<api>.execute-api.us-east-1.amazonaws.com npm run dev
```

`public/config.json` local:

```json
{ "authDomain": "<LoginDomainUrl>", "userPoolClientId": "<UserPoolClientId>" }
```

Os dois valores saem das saídas da stack `agentic-payments-x402-buyer`. O endereço
`http://localhost:5173/` já está liberado como retorno de login.
