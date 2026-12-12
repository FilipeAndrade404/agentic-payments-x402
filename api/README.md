# api

API do buyer: cria a tarefa e grava o teto de gasto dela. Toda rota exige o **token de acesso** do
Cognito, verificado duas vezes:

1. No API Gateway, pelo autorizador JWT: assinatura, emissor (o user pool), validade e `client_id`.
   Sem token válido, a resposta é **401 e a Lambda nem roda**, então nenhuma tarefa é criada.
2. Na Lambda ([`src/auth.ts`](src/auth.ts)): `token_use` precisa ser `access`, o que recusa o token
   de ID que o autorizador também aceitaria, e `client_id` precisa ser o deste app.

| Rota                | O que faz                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------- |
| `POST /tarefas`     | Cria a tarefa: `{ "pergunta": "...", "tetoUsdc": "0.05" }`. Teto padrão 0.05; `"0"` desativa compras; máximo 1 |
| `GET /tarefas/{id}` | Mostra a tarefa ao dono: status, teto, gasto, reservado, disponível e resposta                                 |

O teto é gravado **uma vez**, na criação, no item da tarefa que a carteira lê. A role desta API tem
só `GetItem` e `PutItem`, sem `UpdateItem`, então nem ela consegue mudar um teto depois. A carteira
só move valores entre disponível, reservado e confirmado. O modelo não tem nenhum caminho até a
tabela.

Tarefa de outro usuário responde 404, igual a uma tarefa que não existe.

## Comandos

```bash
npm ci
npm run check   # format, lint, tipos, testes (cobertura >= 80%) e build da Lambda (dist/lambda.mjs)
```
