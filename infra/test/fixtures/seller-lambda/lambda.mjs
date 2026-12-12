// Stand-in for seller/dist/lambda.mjs so infra tests do not depend on a seller build.
export const handler = async () => ({ statusCode: 200, body: 'ok' });
