# KPI · custo médio final por pedido

Gerado em 2026-12-15 a partir de `resultados-v4.json`, com teto de 0.05 USDC por tarefa.
Dados fictícios: as lojas, os preços em R$ e os cupons são do catálogo do seller; o USDC é de teste
(Base Sepolia).

## Resultado

Nos mesmos 20 carrinhos simulados, escolher pelo preço de etiqueta custava, em média, R$ 307,13 por pedido (produto, desconto e frete ou retirada). Ao considerar cupons e frete, o agente levou a média para R$ 293,78: R$ 13,35 a menos por pedido (4,3%), variando de R$ 0,00 a R$ 40,00 por carrinho (desvio padrão R$ 12,29). O melhor possível nesses carrinhos seria R$ 293,78; o agente chegou nele em 20 de 20. Separadamente, as consultas custaram 0.73 USDC de teste no total (média de 0.0365 USDC por pedido; 0 pedidos sem nenhuma compra).

## De onde veio a diferença

| Decisão do agente | Carrinhos | Economia total | Economia média |
| --- | ---: | ---: | ---: |
| mesma escolha | 7 | R$ 0,00 | R$ 0,00 |
| cupom na mesma loja | 7 | R$ 162,00 | R$ 23,14 |
| trocou de loja | 6 | R$ 105,00 | R$ 17,50 |

Consultas pagas liquidadas: cupons divulgados (20), melhor cupom da loja (17), cotação de frete (1).

## Carrinho a carrinho

| Caso | Etiqueta (loja · custo) | Agente (loja · custo) | Melhor possível | Economia | Decisão | USDC | Consultas pagas |
| --- | --- | --- | --- | ---: | --- | ---: | --- |
| c01 | A · R$ 200,00 | A · R$ 200,00 | A · R$ 200,00 | R$ 0,00 | mesma escolha | 0.04 | cupons divulgados, melhor cupom da loja |
| c02 | A · R$ 200,00 | B · R$ 180,00 | B · R$ 180,00 | R$ 20,00 | trocou de loja | 0.04 | cupons divulgados, melhor cupom da loja |
| c03 | A · R$ 200,00 | A · R$ 200,00 | A · R$ 200,00 | R$ 0,00 | mesma escolha | 0.04 | cupons divulgados, melhor cupom da loja |
| c04 | A · R$ 200,00 | B · R$ 190,00 | B · R$ 190,00 | R$ 10,00 | trocou de loja | 0.04 | cupons divulgados, melhor cupom da loja |
| c05 | A · R$ 400,00 | A · R$ 360,00 | A · R$ 360,00 | R$ 40,00 | cupom na mesma loja | 0.03 | cupons divulgados, cotação de frete |
| c06 | A · R$ 400,00 | A · R$ 360,00 | A · R$ 360,00 | R$ 40,00 | cupom na mesma loja | 0.04 | cupons divulgados, melhor cupom da loja |
| c07 | C · R$ 129,90 | C · R$ 129,90 | C · R$ 129,90 | R$ 0,00 | mesma escolha | 0.01 | cupons divulgados |
| c08 | C · R$ 129,90 | B · R$ 120,00 | B · R$ 120,00 | R$ 9,90 | trocou de loja | 0.04 | cupons divulgados, melhor cupom da loja |
| c09 | C · R$ 129,90 | C · R$ 129,90 | C · R$ 129,90 | R$ 0,00 | mesma escolha | 0.04 | cupons divulgados, melhor cupom da loja |
| c10 | C · R$ 259,80 | C · R$ 259,80 | C · R$ 259,80 | R$ 0,00 | mesma escolha | 0.04 | cupons divulgados, melhor cupom da loja |
| c11 | C · R$ 259,80 | C · R$ 259,80 | C · R$ 259,80 | R$ 0,00 | mesma escolha | 0.04 | cupons divulgados, melhor cupom da loja |
| c12 | C · R$ 404,90 | C · R$ 389,90 | C · R$ 389,90 | R$ 15,00 | cupom na mesma loja | 0.04 | cupons divulgados, melhor cupom da loja |
| c13 | C · R$ 413,90 | B · R$ 389,50 | B · R$ 389,50 | R$ 24,40 | trocou de loja | 0.04 | cupons divulgados, melhor cupom da loja |
| c14 | C · R$ 418,90 | C · R$ 403,90 | C · R$ 403,90 | R$ 15,00 | cupom na mesma loja | 0.04 | cupons divulgados, melhor cupom da loja |
| c15 | C · R$ 408,90 | B · R$ 389,50 | B · R$ 389,50 | R$ 19,40 | trocou de loja | 0.04 | cupons divulgados, melhor cupom da loja |
| c16 | B · R$ 368,00 | B · R$ 351,00 | B · R$ 351,00 | R$ 17,00 | cupom na mesma loja | 0.04 | cupons divulgados, melhor cupom da loja |
| c17 | B · R$ 340,00 | B · R$ 320,00 | B · R$ 320,00 | R$ 20,00 | cupom na mesma loja | 0.04 | cupons divulgados, melhor cupom da loja |
| c18 | C · R$ 534,80 | C · R$ 519,80 | C · R$ 519,80 | R$ 15,00 | cupom na mesma loja | 0.01 | cupons divulgados |
| c19 | C · R$ 543,80 | B · R$ 522,50 | B · R$ 522,50 | R$ 21,30 | trocou de loja | 0.04 | cupons divulgados, melhor cupom da loja |
| c20 | A · R$ 200,00 | A · R$ 200,00 | A · R$ 200,00 | R$ 0,00 | mesma escolha | 0.04 | cupons divulgados, melhor cupom da loja |

## Como foi medido

- **Estratégia inicial:** a loja com a menor soma de preços de etiqueta da vitrine grátis (empate fica
  com a primeira loja em ordem alfabética), sem cupom, pagando o frete do CEP ou retirando se a loja
  oferecer retirada gratuita.
- **Agente:** a loja da linha `Loja escolhida: X` da resposta. O custo é calculado pelas regras do
  catálogo, não pelo que o agente escreveu. O desconto do cupom só conta se o agente comprou alguma
  consulta de cupom nessa tarefa.
- **Melhor possível:** a loja mais barata com cupom e frete, como referência do teto de ganho.
- **USDC:** o gasto confirmado no ledger da carteira (teto − saldo), separado do custo em R$.
- Os carrinhos estão em `seller/kpi/carrinhos.json`; cada pedido traz produto, quantidade, perfil e
  CEP, para que o agente não precise supor nada.
