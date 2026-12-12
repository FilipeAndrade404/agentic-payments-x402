export class Unauthorized extends Error {}

/** Claims API Gateway's JWT authorizer passes along after checking signature, issuer and expiry. */
export type Claims = Record<string, unknown> | undefined;

/**
 * Accepts only a Cognito **access token** issued to this app's client. API Gateway already
 * rejected missing, expired or forged tokens; this second check refuses an ID token (which the
 * authorizer would also accept) and a token from another client of the same pool.
 */
export function userFromAccessToken(claims: Claims, clientId: string): string {
  if (!claims) throw new Unauthorized('token ausente');
  if (claims.token_use !== 'access') throw new Unauthorized('use o token de acesso');
  if (claims.client_id !== clientId) throw new Unauthorized('token de outro cliente');
  const sub = claims.sub;
  if (typeof sub !== 'string' || sub.length === 0) throw new Unauthorized('token sem usuário');
  return sub;
}
