// Stand-in for api/dist/lambda.mjs so infra tests do not depend on an api build.
export const handler = async () => ({ statusCode: 200, body: 'ok' });
