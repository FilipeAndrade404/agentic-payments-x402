/**
 * As três ofertas pagas da trilha Compras: fonte única para o x402 (preço cobrado no HTTP 402)
 * e para a vitrine gratuita `GET /ofertas` (preço, cobertura e atualização de cada oferta).
 */

/** Base Sepolia no formato CAIP-2 exigido pelo x402 v2. */
export const NETWORK = 'eip155:84532' as const;

export interface PaidOffer {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  /** Preço por chamada em USDC de teste (1 USDC = US$ 1). */
  readonly precoUsdc: string;
  readonly descricao: string;
  readonly cobertura: string;
  readonly atualizacao: string;
}

export const PAID_OFFERS: readonly PaidOffer[] = [
  {
    method: 'GET',
    path: '/agregador/cupons',
    precoUsdc: '0.01',
    descricao:
      'Cupons divulgados por várias lojas, com desconto, validade e regras públicas. Útil quando o ' +
      'comprador ainda está escolhendo a loja.',
    cobertura: 'Lojas A, B e C; todos os cupons públicos, vigentes e encerrados',
    atualizacao: 'Diária',
  },
  {
    method: 'POST',
    path: '/loja/cupons/aplicaveis',
    precoUsdc: '0.03',
    descricao:
      'Melhor cupom aceito para um carrinho e perfil de cliente específicos, com o subtotal ' +
      'após o desconto.',
    cobertura: 'Uma loja (A, B ou C) por consulta, carrinho de até 20 itens',
    atualizacao: 'No momento da consulta',
  },
  {
    method: 'POST',
    path: '/entregas/cotacoes',
    precoUsdc: '0.02',
    descricao: 'Frete e prazo das ofertas finalistas para o CEP informado.',
    cobertura: 'Até 3 lojas finalistas por consulta; CEPs de todo o Brasil',
    atualizacao: 'No momento da consulta',
  },
];
