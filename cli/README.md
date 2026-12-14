# cli

A linha de comando do buyer. O PDF permite configurar o teto "em _Opções avançadas_ **ou por CLI**".
Ela usa o mesmo login da página e a mesma API, e não guarda segredo nenhum.

```bash
npm ci && npm run build
export BUYER_APP_URL=https://<id>.execute-api.us-east-1.amazonaws.com   # saída FrontendUrl da stack buyer
# PowerShell: $env:BUYER_APP_URL = "https://<id>.execute-api.us-east-1.amazonaws.com"

npm run buyer -- login
npm run buyer -- tarefa "Onde este fone sai mais barato com entrega? É minha primeira compra na loja B. CEP 01001-000." --teto 0.05
npm run buyer -- tarefa "<mesmo pedido>" --teto 0.03
npm run buyer -- status <id>
npm run buyer -- sem-token        # teste de acesso: chama a API sem token e espera 401
```

| Comando                      | O que faz                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| `login`                      | Abre o Cognito managed login no navegador e recebe o retorno em `localhost:8787` (código + PKCE) |
| `tarefa "<pedido>" --teto X` | Cria a tarefa com o teto X (padrão da API: 0.05; 0 desativa compras) e acompanha até a resposta  |
| `status <id>`                | Mostra status, resposta, consultas pagas e totais                                                |
| `sem-token "<pedido>"`       | `POST /tarefas` sem `Authorization`: sai com código 0 só se a resposta for 401                   |
| `logout`                     | Apaga o token salvo                                                                              |

Opções: `--app <url>`, `--sem-esperar` e `--json`, que imprime a resposta da API como está.

## Login e token

A CLI nunca pede nem vê a senha: o login acontece na página do Cognito. Ela guarda só o **token de
acesso** (vale 1 hora) em `~/.config/agentic-payments-x402/session.json`, com permissão 600. Esse
token não altera o teto: o teto é gravado pela API quando a tarefa nasce. O `--teto` é conferido
aqui e de novo na API.

## Comandos de desenvolvimento

```bash
npm run check   # format, lint, tipos, testes (cobertura >= 80%) e build
```
