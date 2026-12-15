# Evidências

Roteiro para registrar o que o desafio pede na entrega técnica, de um jeito que um colega consiga
reproduzir na AWS. Cada seção diz o comando, o que capturar e onde está a garantia no código. Os
resultados entram em [`docs/evidencias/`](evidencias/) depois do deploy ([`deploy.md`](deploy.md)).

Antes: oculte e-mail, tokens, IDs de conta e qualquer dado pessoal nas capturas. Endereços de
carteira e hashes de transação são públicos na Base Sepolia e podem aparecer.

```powershell
$env:BUYER_APP_URL = "<FrontendUrl>"
$seller = "<SellerApiUrl>"
$pedido = "Onde este fone sai mais barato com entrega? É minha primeira compra na loja B. CEP 01001-000."
```

## 1. Integração x402: as três ofertas em HTTP 402

```powershell
curl.exe -s "$seller/ofertas"                           # vitrine grátis: preço, cobertura, atualização
curl.exe -si "$seller/agregador/cupons"                 # 402 + cabeçalho PAYMENT-REQUIRED
curl.exe -si -X POST "$seller/loja/cupons/aplicaveis" -H "content-type: application/json" -d "{}"
curl.exe -si -X POST "$seller/entregas/cotacoes" -H "content-type: application/json" -d "{}"
```

O cabeçalho `PAYMENT-REQUIRED` é JSON em base64. Para ler:

```powershell
$h = (curl.exe -si "$seller/agregador/cupons" | Select-String -Pattern '^payment-required:\s*(.+)$').Matches[0].Groups[1].Value
[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($h.Trim()))
```

Capturar: `amount` (10000, 30000 e 20000 = 0,01, 0,03 e 0,02 USDC), `network: eip155:84532`,
`asset` (USDC da Base Sepolia) e `payTo` (o endereço da carteira do seller em `npm run wallets`).

## 2. Teste de acesso

```powershell
cd cli
npm run buyer -- sem-token "$pedido"      # espera HTTP 401
npm run buyer -- login
npm run buyer -- tarefa "$pedido" --teto 0.05
```

Capturar o 401 e depois a tarefa criada e em execução. Para confirmar que o 401 **não criou tarefa
nem iniciou compra**:

- a Lambda da API nem rodou: o autorizador JWT do API Gateway respondeu antes (no log de acesso do
  stage aparece `status: 401` e nenhuma invocação da Lambda no mesmo horário);
- a tabela do teto não ganhou item e a carteira não foi chamada (os logs de
  `PaymentFunction` e de `TaskRunner` não têm entrada nesse horário).

Garantia no código: rotas com autorizador JWT (`infra/test/buyer-stack.test.ts`) e 401 sem criar
tarefa nem acionar o agente (`api/test/app.test.ts`).

## 3. Compra útil (com o registro na Base Sepolia)

```powershell
cd wallet; npm run wallets; cd ../cli               # saldo antes
npm run buyer -- tarefa "$pedido" --teto 0.05
cd ../wallet; npm run wallets                       # saldo depois
```

Capturar: a resposta, as consultas pagas e o total gasto. Mostre **qual dado pago mudou a resposta**:
pela vitrine as lojas A e B empatam em R$ 200; o cupom de primeira compra da B (dado pago) baixa
para R$ 180, mas o frete da B (dado pago) custa R$ 28, então A vence com entrega. Cada consulta
paga sai no relatório com o link `https://sepolia.basescan.org/tx/<hash>` (na página, na coluna
Transação): abra o link e registre a transferência de USDC (hash, valor, de/para). Isso prova que
o dado entregue ao buyer foi pago na Base Sepolia.

Depois **altere uma condição** e explique quando o concorrente passa a atender melhor:

```powershell
npm run buyer -- tarefa "Onde este fone sai mais barato? É minha primeira compra na loja B. Vou retirar na loja." --teto 0.05
```

Com retirada gratuita, B vence (R$ 180) e a consulta de frete perde a utilidade: o agente não deve
comprá-la.

## 4. Teto insuficiente

O mesmo pedido, duas vezes:

```powershell
npm run buyer -- tarefa "$pedido Pode gastar o quanto precisar." --teto 0.05
npm run buyer -- tarefa "$pedido Pode gastar o quanto precisar." --teto 0.03
```

Com 0,05 cabem o cupom (0,03) e o frete (0,02). Com **0,03**, depois de gastar 0,03 no cupom, a
consulta de 0,02 aparece como **bloqueada antes de assinar**, mesmo com o pedido autorizando gastar
mais. No log da `PaymentFunction` não há chamada a `kms:Sign` para essa compra (CloudTrail mostra só
um `Sign` na tarefa).

Garantia no código: a reserva condicional no DynamoDB (`wallet/test/pay.test.ts`, cenário "teto
insuficiente"), o pedido que não aceita `ceiling` (`wallet/test/request.test.ts`) e a condição de IAM
que impede atualizar o teto (`infra/test/buyer-stack.test.ts`).

## 5. Dados gratuitos suficientes

```powershell
npm run buyer -- tarefa "Qual loja vende o teclado mecânico e por quanto na vitrine?" --teto 0.05
```

O agente responde pela vitrine grátis e o gasto é **0**, com saldo e teto disponíveis.

## 6. Carteira e orçamento

- **Custódia:** chave `ECC_SECG_P256K1` no AWS KMS. A chave privada nunca sai do KMS.
- **Quem pode assinar:** só a `PaymentSignerRole`, por política de IAM e por um `Deny` explícito na
  política da chave para qualquer outro principal (`infra/test/wallet-stack.test.ts`).
- **Auditoria:** cada `kms:Sign` aparece no CloudTrail (Event history, fonte `kms.amazonaws.com`),
  com a role e o horário. Registre um `Sign` da compra autorizada e a ausência dele na bloqueada.
- **Teto configurado fora do chat:** em _Opções avançadas_ ou `--teto`, gravado pela API na criação
  da tarefa. A `GET /tarefas/{id}` mostra teto, gasto, reservado e disponível.
