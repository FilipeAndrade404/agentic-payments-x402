# KPI · custo médio final por pedido

A trilha Compras pede este KPI: **custo médio final por pedido, incluindo produto, desconto e
frete**. Este roteiro mede o KPI nos mesmos 20 carrinhos simulados com duas estratégias:

| Estratégia | Como escolhe a loja | Paga cupom? | Paga frete? |
| --- | --- | --- | --- |
| **Inicial** (preço de etiqueta) | menor soma de preços da vitrine grátis; num empate, a primeira em ordem alfabética | não | sim, ou retira se a loja tiver retirada gratuita |
| **Agente** | a linha `Loja escolhida: X` da resposta | só se comprou consulta de cupom | sim, ou retira se a loja tiver retirada gratuita |

O custo de cada escolha sai das regras do catálogo do seller (`seller/src/shopping.ts`), as mesmas
que as rotas pagas vendem. Por isso o número mede o efeito da decisão do agente, não o que ele
escreveu sobre preços. O gasto em USDC é medido à parte, a partir do ledger da carteira.

## Os carrinhos

Os carrinhos estão em [`seller/kpi/carrinhos.json`](../seller/kpi/carrinhos.json). Cada um traz:
- produto e quantidade (há carrinhos com 2 unidades e com 2 produtos);
- perfil (primeira compra na loja B, na C ou em nenhuma);
- CEP das cinco regiões;
- entrega ou retirada.

O texto do pedido é gerado desses campos (`questionFor`), e um teste garante que os dois batem.

Em 7 dos 20 carrinhos a etiqueta já acerta. Nesses, a melhor atitude do agente é não gastar nada.
Com escolhas perfeitas, a média cairia de **R$ 307,13** para **R$ 293,78** (−4,3%). O resultado
real do agente fica entre esses dois valores, ou abaixo do primeiro se ele errar.

## Como rodar (manual, pelo terminal)

Pré-requisitos:
- deploy feito, com a versão do agente que escreve `Loja escolhida` (seção 3 de
  [deploy.md](deploy.md));
- `BUYER_APP_URL` definido;
- login feito (`npm run buyer -- login`).

```powershell
cd cli
npm run build
npm run buyer -- kpi ../seller/kpi/carrinhos.json --teto 0.05 --saida kpi-resultados.json
```

Cada carrinho vira uma tarefa normal do buyer, com teto de 0,05 USDC, uma depois da outra (em torno
de 15 minutos). O arquivo é salvo depois de cada carrinho. Se a execução cair, rode o mesmo comando
de novo: os carrinhos já concluídos são mantidos e não pagam outra vez.

Custo da execução:
- no máximo 20 × 0,05 = **1 USDC de teste**, que não vale nada;
- os tokens do Bedrock (Claude Haiku 4.5) e do AgentCore, que devem ficar abaixo de US$ 1.

Para medir **outra versão do agente** nos mesmos carrinhos, use outro `--saida` (por exemplo,
`kpi-resultados-v2.json`). Com o mesmo arquivo, o comando reaproveitaria os carrinhos já concluídos
pela versão anterior.

Depois, calcule o KPI:

```powershell
cd ../seller
npm run build
npm run kpi -- ../cli/kpi-resultados.json ../docs/kpi-resultado.md
```

O terminal mostra a frase do resultado. O relatório completo vai para `docs/kpi-resultado.md`, com:
- o resultado;
- de onde veio a diferença (mesma escolha, cupom na mesma loja ou troca de loja);
- a tabela carrinho a carrinho;
- o método.

Um carrinho cuja tarefa falhou, ou cuja resposta veio sem a linha `Loja escolhida`, fica fora das
médias e aparece contado no relatório.

## Como usar na apresentação

O PDF pede o problema, a solução e o resultado. Para o resultado, informe:
- quantos casos foram usados;
- a média antes e depois, e a variação por carrinho;
- qual decisão do agente contribuiu, na tabela "De onde veio a diferença";
- o USDC gasto nas consultas, separado do custo em R$.

A primeira frase do relatório já segue esse formato.
