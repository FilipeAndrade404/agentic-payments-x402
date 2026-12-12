/** What the CLI needs, read from the deployed app's /config.json (the same file the page uses). */
export interface AppConfig {
  appUrl: string;
  authDomain: string;
  userPoolClientId: string;
}

export function appUrlFrom(flag: string | undefined, env: NodeJS.ProcessEnv): string {
  const value = flag ?? env.BUYER_APP_URL;
  if (!value) {
    throw new Error(
      'Informe a URL do app com --app ou BUYER_APP_URL (saída FrontendUrl da stack buyer).',
    );
  }
  const url = new URL(value);
  if (url.protocol !== 'https:') throw new Error('A URL do app precisa ser https://.');
  return url.origin;
}

export async function loadConfig(
  appUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AppConfig> {
  const response = await fetchImpl(`${appUrl}/config.json`);
  if (!response.ok) throw new Error(`Não foi possível ler ${appUrl}/config.json.`);
  const value = (await response.json()) as Record<string, unknown>;
  const { authDomain, userPoolClientId } = value;
  if (
    typeof authDomain !== 'string' ||
    !authDomain.startsWith('https://') ||
    typeof userPoolClientId !== 'string'
  ) {
    throw new Error('config.json inválido.');
  }
  return { appUrl, authDomain: authDomain.replace(/\/$/, ''), userPoolClientId };
}
