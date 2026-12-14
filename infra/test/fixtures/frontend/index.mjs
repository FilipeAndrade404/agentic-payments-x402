// Stand-in for frontend/dist-lambda/index.mjs so infra tests do not depend on a frontend build.
export const handler = async () => ({ statusCode: 200, body: 'ok' });
