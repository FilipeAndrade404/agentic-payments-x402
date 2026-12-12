/** Deploy-time configuration, served as /config.json next to the app (written by CDK). */
export interface AppConfig {
  /** Cognito managed login, e.g. https://<prefix>.auth.us-east-1.amazoncognito.com */
  authDomain: string;
  userPoolClientId: string;
}

export async function loadConfig(fetchImpl: typeof fetch = fetch): Promise<AppConfig> {
  const response = await fetchImpl('/config.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('Configuração do app indisponível.');
  const value: unknown = await response.json();
  if (typeof value !== 'object' || value === null) throw new Error('Configuração do app inválida.');
  const { authDomain, userPoolClientId } = value as Record<string, unknown>;
  if (typeof authDomain !== 'string' || !authDomain.startsWith('https://')) {
    throw new Error('Configuração do app inválida.');
  }
  if (typeof userPoolClientId !== 'string' || userPoolClientId.length === 0) {
    throw new Error('Configuração do app inválida.');
  }
  return { authDomain: authDomain.replace(/\/$/, ''), userPoolClientId };
}
