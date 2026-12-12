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

S3 privado + CloudFront. O CloudFront também encaminha `/tarefas` para a API do buyer, então a página
e a API têm a mesma origem (sem CORS). A configuração (`config.json`: domínio de login e client id)
é gravada pelo CDK no deploy. Cabeçalhos de segurança, incluindo uma Content-Security-Policy estrita,
vêm do CloudFront.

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
