# wallet

Carteira do buyer: a Lambda de pagamento que compra uma rota do seller para uma tarefa. É o único
código que chama `kms:Sign`, e só pela role de pagamento.

O agente pede só isto:

```json
{
  "taskId": "task-0001",
  "path": "/loja/cupons/aplicaveis",
  "method": "POST",
  "body": { "loja": "B" }
}
```

Teto, preço, destinatário e rede não fazem parte do pedido. Qualquer campo a mais é recusado,
então o modelo não consegue mudar nenhum deles.

## A ordem de uma compra

| Passo | O que acontece                                                                            | Se falhar                               |
| ----- | ----------------------------------------------------------------------------------------- | --------------------------------------- |
| 1     | Chama o seller **sem pagar**                                                              | Resposta sem 402 = dado grátis, gasto 0 |
| 2     | Lê o 402 e confere rede (`eip155:84532`), ativo (USDC Base Sepolia), destinatário e valor | `blocked`, nada reservado               |
| 3     | **Reserva** o valor no teto da tarefa, numa transação condicional do DynamoDB             | `blocked` (saldo, teto 0, tarefa)       |
| 4     | Assina no KMS **só** a transferência EIP-3009 aprovada                                    | Reserva liberada                        |
| 5     | Reenvia com `PAYMENT-SIGNATURE`; se o seller liquidou, a reserva vira gasto confirmado    | Erro do seller: reserva liberada        |

O saldo disponível é `teto − gastos confirmados − reservas pendentes`. Se o seller não responde
depois da assinatura, a reserva **fica** (`pending`): o dinheiro pode ter saído, então ela continua
contando contra o teto até a conciliação.

## Onde está cada portão

- [`src/request.ts`](src/request.ts): o que o agente pode pedir.
- [`src/guard.ts`](src/guard.ts): rede, ativo, destinatário, valor e esquema do 402.
- [`src/ledger.ts`](src/ledger.ts): teto, reservas e gasto confirmado (DynamoDB, condicional).
- [`src/kms-signer.ts`](src/kms-signer.ts): último portão. Confere o EIP-712 antes do KMS e assina
  uma vez só. A chave privada nunca sai do KMS: o código só vê digest e assinatura.
- [`src/pay.ts`](src/pay.ts): a ordem acima.

Os testes de [`test/pay.test.ts`](test/pay.test.ts) cobrem os cenários do desafio (compra útil,
teto insuficiente, dados gratuitos) e provam que, em todo bloqueio, o KMS não foi chamado.

## Comandos

```bash
npm ci
npm run check   # format, lint, tipos, testes (cobertura >= 80%) e build da Lambda (dist/lambda.mjs)
```

## Endereços e saldos

```bash
npm run build
npm run wallets   # com seu perfil AWS: endereço e saldo USDC (Base Sepolia) das duas carteiras KMS
```

Lê só a chave pública (`kms:GetPublicKey`) e o saldo na rede pública. Use o endereço do buyer na
faucet da Circle e rode de novo antes e depois de uma compra para a evidência.
