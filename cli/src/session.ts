import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** The access token only (one hour), kept between commands in a file only the user can read. */
export interface Session {
  appUrl: string;
  accessToken: string;
  expiresAt: number;
}

const SKEW_MS = 60_000;

export function sessionPath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
  return join(base, 'agentic-payments-x402', 'session.json');
}

export async function saveSession(path: string, session: Session): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(session), { mode: 0o600 });
  await chmod(path, 0o600);
}

/** The saved session for this app, unless it expires within a minute. */
export async function loadSession(
  path: string,
  appUrl: string,
  now = Date.now(),
): Promise<Session | undefined> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
  try {
    const session = JSON.parse(text) as Partial<Session>;
    if (
      session.appUrl === appUrl &&
      typeof session.accessToken === 'string' &&
      typeof session.expiresAt === 'number' &&
      session.expiresAt - SKEW_MS > now
    ) {
      return { appUrl, accessToken: session.accessToken, expiresAt: session.expiresAt };
    }
  } catch {
    // a broken file is the same as no session
  }
  return undefined;
}

export async function clearSession(path: string): Promise<void> {
  await rm(path, { force: true });
}
