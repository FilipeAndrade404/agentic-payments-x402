// Stand-in for wallet/dist/lambda.mjs so infra tests do not depend on a wallet build.
export const handler = async () => ({ statusCode: 200, body: 'ok' });
