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
| `GET /tarefas/{id}` | Mostra a tarefa ao dono: status, teto, gasto, reservado, disponível, resposta e compras                        |

O teto é gravado **uma vez**, na criação, no item da tarefa que a carteira lê. A role desta API tem
só `GetItem` e `PutItem`, sem `UpdateItem`, então nem ela consegue mudar um teto depois. A carteira
só move valores entre disponível, reservado e confirmado. O modelo não tem nenhum caminho até a
tabela.

Tarefa de outro usuário responde 404, igual a uma tarefa que não existe.

## Execução da tarefa

Depois de validar o token e gravar a tarefa com o teto, `POST /tarefas` aciona o **runner**
([`src/runner.ts`](src/runner.ts)) de forma assíncrona e responde na hora. O runner:

1. muda a tarefa de `CRIADA` para `EM_ANDAMENTO`, uma vez só (evento repetido não roda de novo);
2. chama o agente no AgentCore com `{ taskId, pergunta }`;
3. grava `CONCLUIDA` ou `FALHOU`, a resposta e a lista de compras.

Os valores (gasto, reservado, disponível) vêm sempre do registro da carteira, não do texto do
agente. A role do runner tem `UpdateItem` com uma condição de IAM que recusa qualquer atualização
de `ceiling`, saldos, `owner` ou `question`.

## Comandos

```bash
npm ci
npm run check   # format, lint, tipos, testes (cobertura >= 80%) e build da Lambda (dist/lambda.mjs)
```
