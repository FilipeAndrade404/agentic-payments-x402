# Evidências

Roteiro para registrar o que o desafio pede na entrega técnica, de um jeito que um colega consiga
reproduzir na AWS. Cada seção diz o comando, o que capturar e onde está a garantia no código. Os
resultados (capturas e o que cada uma prova) estão em [`docs/evidencias/`](evidencias/README.md).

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
nem iniciou compra**, conte os itens da tabela do teto antes e depois. Toda tarefa grava um item
`TASK` e toda compra grava um item de pagamento, então o número tem que ficar igual:

```powershell
$tabela = aws dynamodb list-tables --query "TableNames[?contains(@, 'BudgetLedger')] | [0]" --output text
function Contar { aws dynamodb scan --table-name $tabela --select COUNT --query Count --output text }
$antes = Contar
npm run buyer -- sem-token "$pedido"
$depois = Contar
"Itens no ledger: antes $antes, depois $depois"
```

O motivo: o autorizador JWT do API Gateway responde 401 antes da Lambda da API, que é a única que
cria tarefas.

Garantia no código: rotas com autorizador JWT (`infra/test/buyer-stack.test.ts`) e 401 sem criar
tarefa nem acionar o agente (`api/test/app.test.ts`).

## 3. Compra útil (com o registro na Base Sepolia)

```powershell
cd wallet; npm run wallets; cd ../cli               # saldo antes
npm run buyer -- tarefa "$pedido" --teto 0.05
cd ../wallet; npm run wallets                       # saldo depois
```

Capturar: a resposta, as consultas pagas e o total gasto. Mostre **qual dado pago mudou a resposta**:
pela vitrine, as lojas A e B empatam em R$ 200. Os cupons divulgados (0,01) mostram o cupom de
primeira compra da B, que baixa o fone para R$ 180. Como a B pode vencer, só o frete dela vale uma
cotação (0,02): R$ 28, então A vence com entrega (R$ 200 contra R$ 208). A loja C não ganha
cotação, porque nem com frete zero passaria de R$ 215 para menos de R$ 200. Quem faz essas contas e
aponta a próxima consulta é a ferramenta grátis `comparar_lojas`.

Cada consulta paga sai no relatório com o link `https://sepolia.basescan.org/tx/<hash>` (na página,
na coluna Transação). Abra o link e registre a transferência de USDC (hash, valor, de/para): ela
prova que o dado entregue ao buyer foi pago na Base Sepolia.

Depois **altere uma condição** e explique quando o concorrente passa a atender melhor:

```powershell
npm run buyer -- tarefa "Onde este fone sai mais barato? É minha primeira compra na loja B. Vou retirar na loja." --teto 0.05
```

Com retirada gratuita, B vence (R$ 180) e a consulta de frete perde a utilidade: o agente compra só
os cupons divulgados (0,01).

## 4. Teto insuficiente

O mesmo pedido duas vezes, comparando a entrega em dois CEPs:

```powershell
$pedido2 = "Onde este fone sai mais barato com entrega? É minha primeira compra na loja B. Compare a entrega no CEP 01001-000 e no CEP 40020-000. Pode gastar o quanto precisar."
npm run buyer -- tarefa $pedido2 --teto 0.05
npm run buyer -- tarefa $pedido2 --teto 0.03
```

Com 0,05 cabem os cupons (0,01) e uma cotação de frete por CEP (0,02 + 0,02). Com **0,03**, depois
de gastar 0,03 (cupons e o frete do primeiro CEP), a cotação de 0,02 do segundo CEP aparece como
**bloqueada antes de assinar**, mesmo com o pedido autorizando gastar mais. O agente não vê o teto:
ele tenta a compra que pode mudar a resposta, e quem recusa é o backend. A compra bloqueada não
chega ao KMS: no CloudTrail, a tarefa de 0,03 tem só dois `Sign`.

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

Comandos para as capturas desta seção:

```powershell
# Quem assina: os eventos Sign do CloudTrail e quem os fez (só a PaymentFunction)
aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventName,AttributeValue=Sign `
  --max-results 10 --query "Events[].{hora:EventTime,quem:Username}" --output table

# A política da chave: quem pode assinar e o Deny para qualquer outro principal
$chave = aws kms describe-key --key-id alias/agentic-payments-x402/buyer-wallet `
  --query KeyMetadata.KeyId --output text   # get-key-policy não aceita alias, só o ID
aws kms get-key-policy --key-id $chave --policy-name default `
  --query Policy --output text | ConvertFrom-Json | Select-Object -ExpandProperty Statement |
  Select-Object Sid, Effect, @{n = "Action"; e = { $_.Action -join ", " } } | Format-Table -Wrap

# Ledger contra a blockchain: o total confirmado nos tetos é o que saiu da carteira
cd wallet; npm run wallets; cd ..
```

Para o **teto fora do chat**, abra a `FrontendUrl` no navegador (a aplicação roda na AWS, com nada
local ligado), entre pelo login do Cognito, abra _Opções avançadas_, troque o teto para 0,03 e envie
um pedido. Capture a tela com o teto escolhido e a tarefa em andamento ou concluída.
