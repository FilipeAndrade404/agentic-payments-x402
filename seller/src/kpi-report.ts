import { brl, type KpiRow, type KpiSummary, usdc } from './kpi.js';

const ROUTE_NAMES: Record<string, string> = {
  '/agregador/cupons': 'cupons divulgados',
  '/loja/cupons/aplicaveis': 'melhor cupom da loja',
  '/entregas/cotacoes': 'cotação de frete',
};

function percent(value: number): string {
  return `${value.toFixed(1).replace('.', ',')}%`;
}

/** A frase do resultado no formato que o desafio pede para a apresentação. */
export function headline(summary: KpiSummary): string {
  if (summary.comDecisao === 0) return 'Nenhum carrinho teve uma loja escolhida pelo agente.';
  const lines = [
    `Nos mesmos ${String(summary.comDecisao)} carrinhos simulados, escolher pelo preço de etiqueta custava, em média, ${brl(Math.round(summary.mediaEtiqueta))} por pedido (produto, desconto e frete ou retirada).`,
    `Ao considerar cupons e frete, o agente levou a média para ${brl(Math.round(summary.mediaAgente))}: ${brl(Math.round(summary.economiaMedia))} a menos por pedido (${percent(summary.economiaPercentual)}), variando de ${brl(summary.economiaMin)} a ${brl(summary.economiaMax)} por carrinho (desvio padrão ${brl(Math.round(summary.desvioPadrao))}).`,
    `O melhor possível nesses carrinhos seria ${brl(Math.round(summary.mediaMelhor))}; o agente chegou nele em ${String(summary.acertouMelhor)} de ${String(summary.comDecisao)}.`,
    `Separadamente, as consultas custaram ${usdc(summary.gastoTotalMicro)} USDC de teste no total (média de ${usdc(Math.round(summary.gastoMedioMicro))} USDC por pedido; ${String(summary.semGasto)} pedidos sem nenhuma compra).`,
  ];
  return lines.join(' ');
}

export function renderMarkdown(
  rows: readonly KpiRow[],
  summary: KpiSummary,
  meta: { geradoEm: string; tetoUsdc: string; arquivo: string },
): string {
  const contribution = Object.entries(summary.porContribuicao)
    .map(
      ([name, { casos, economia }]) =>
        `| ${name} | ${String(casos)} | ${brl(economia)} | ${brl(casos ? Math.round(economia / casos) : 0)} |`,
    )
    .join('\n');
  const routes =
    Object.entries(summary.consultasPorRota)
      .map(([rota, count]) => `${ROUTE_NAMES[rota] ?? rota} (${String(count)})`)
      .join(', ') || 'nenhuma';
  const table = rows
    .map((row) =>
      [
        row.id,
        `${row.etiqueta.loja} · ${brl(row.etiqueta.custo)}`,
        row.agente ? `${row.agente.loja} · ${brl(row.agente.custo)}` : 'sem decisão',
        `${row.melhor.loja} · ${brl(row.melhor.custo)}`,
        row.economia === undefined ? '—' : brl(row.economia),
        row.contribuicao ?? '—',
        usdc(row.gastoMicro),
        row.rotasPagas.map((rota) => ROUTE_NAMES[rota] ?? rota).join(', ') || '—',
      ].join(' | '),
    )
    .map((line) => `| ${line} |`)
    .join('\n');
  const undecided = summary.casos - summary.comDecisao;

  return `# KPI · custo médio final por pedido

Gerado em ${meta.geradoEm} a partir de \`${meta.arquivo}\`, com teto de ${meta.tetoUsdc} USDC por tarefa.
Dados fictícios: as lojas, os preços em R$ e os cupons são do catálogo do seller; o USDC é de teste
(Base Sepolia).

## Resultado

${headline(summary)}
${undecided > 0 ? `\n${String(undecided)} carrinho(s) ficaram sem decisão (tarefa falhou ou a resposta não trouxe "Loja escolhida") e estão fora das médias.\n` : ''}
## De onde veio a diferença

| Decisão do agente | Carrinhos | Economia total | Economia média |
| --- | ---: | ---: | ---: |
${contribution}

Consultas pagas liquidadas: ${routes}.

## Carrinho a carrinho

| Caso | Etiqueta (loja · custo) | Agente (loja · custo) | Melhor possível | Economia | Decisão | USDC | Consultas pagas |
| --- | --- | --- | --- | ---: | --- | ---: | --- |
${table}

## Como foi medido

- **Estratégia inicial:** a loja com a menor soma de preços de etiqueta da vitrine grátis (empate fica
  com a primeira loja em ordem alfabética), sem cupom, pagando o frete do CEP ou retirando se a loja
  oferecer retirada gratuita.
- **Agente:** a loja da linha \`Loja escolhida: X\` da resposta. O custo é calculado pelas regras do
  catálogo, não pelo que o agente escreveu. O desconto do cupom só conta se o agente comprou alguma
  consulta de cupom nessa tarefa.
- **Melhor possível:** a loja mais barata com cupom e frete, como referência do teto de ganho.
- **USDC:** o gasto confirmado no ledger da carteira (teto − saldo), separado do custo em R$.
- Os carrinhos estão em \`seller/kpi/carrinhos.json\`; cada pedido traz produto, quantidade, perfil e
  CEP, para que o agente não precise supor nada.
`;
}
