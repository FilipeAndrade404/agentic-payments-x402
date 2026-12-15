export type Command =
  | { name: 'login' }
  | { name: 'logout' }
  | { name: 'tarefa'; pergunta: string; teto?: string; wait: boolean }
  | { name: 'status'; id: string }
  | { name: 'sem-token'; pergunta: string }
  | { name: 'kpi'; arquivo: string; teto: string; saida: string }
  | { name: 'ajuda' };

export interface Parsed {
  command: Command;
  app?: string;
  json: boolean;
}

export const HELP = `Uso: buyer <comando> [opções]

Comandos:
  login                         entra pelo Cognito (abre o navegador)
  logout                        esquece o token salvo
  tarefa "<pedido>" [--teto X]  cria a tarefa com o teto X em USDC (padrão da API: 0.05;
                                0 desativa compras) e acompanha até a resposta
  status <id>                   mostra a tarefa
  sem-token "<pedido>"          chama a API sem token (teste de acesso: deve dar 401)
  kpi <carrinhos.json>          roda cada carrinho como uma tarefa (teto --teto, padrão 0.05)
                                e grava os resultados em --saida (padrão kpi-resultados.json)

Opções:
  --app <url>      URL do app (FrontendUrl); ou BUYER_APP_URL
  --sem-esperar    com tarefa: só cria, não acompanha
  --saida <arq>    com kpi: arquivo de resultados (retoma de onde parou)
  --json           imprime a resposta da API em JSON`;

const CEILING = /^\d{1,7}([.,]\d{1,6})?$/;

export function parseArgs(argv: string[]): Parsed {
  const positional: string[] = [];
  let app: string | undefined;
  let teto: string | undefined;
  let saida: string | undefined;
  let json = false;
  let wait = true;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--app') app = argv[++i];
    else if (arg === '--teto') teto = argv[++i];
    else if (arg === '--saida') saida = argv[++i];
    else if (arg === '--json') json = true;
    else if (arg === '--sem-esperar') wait = false;
    else if (arg === '-h' || arg === '--help') return { command: { name: 'ajuda' }, json };
    else if (arg.startsWith('--')) throw new Error(`Opção desconhecida: ${arg}`);
    else positional.push(arg);
  }
  const [name, value] = positional;
  const base = { json, ...(app === undefined ? {} : { app }) };
  if (teto !== undefined && !CEILING.test(teto)) {
    throw new Error(
      '--teto deve ser um valor em USDC com até 6 casas, como 0.05 (0 desativa compras).',
    );
  }
  switch (name) {
    case 'login':
    case 'logout':
      return { ...base, command: { name } };
    case 'tarefa': {
      if (!value) throw new Error('Informe o pedido: buyer tarefa "<pedido>" [--teto 0.05]');
      const command: Command = { name: 'tarefa', pergunta: value, wait };
      return {
        ...base,
        command: teto === undefined ? command : { ...command, teto: teto.replace(',', '.') },
      };
    }
    case 'status':
      if (!value) throw new Error('Informe o id: buyer status <id>');
      return { ...base, command: { name: 'status', id: value } };
    case 'sem-token':
      return {
        ...base,
        command: { name: 'sem-token', pergunta: value ?? 'Teste de acesso sem token' },
      };
    case 'kpi':
      if (!value) throw new Error('Informe os carrinhos: buyer kpi <carrinhos.json> [--teto 0.05]');
      return {
        ...base,
        command: {
          name: 'kpi',
          arquivo: value,
          teto: (teto ?? '0.05').replace(',', '.'),
          saida: saida ?? 'kpi-resultados.json',
        },
      };
    case undefined:
    case 'ajuda':
      return { ...base, command: { name: 'ajuda' } };
    default:
      throw new Error(`Comando desconhecido: ${name}`);
  }
}
