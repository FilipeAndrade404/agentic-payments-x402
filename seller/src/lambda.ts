import { GetPublicKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { handle } from '@hono/aws-lambda';
import { createApp } from './app.js';
import { cachedKmsAddress } from './wallet-address.js';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

const kms = new KMSClient({});

const payTo = cachedKmsAddress(requiredEnv('SELLER_WALLET_KEY_ID'), async (keyId) => {
  const { PublicKey } = await kms.send(new GetPublicKeyCommand({ KeyId: keyId }));
  if (!PublicKey) throw new Error('KMS returned no public key');
  return PublicKey;
});

const app = createApp({
  facilitator: new HTTPFacilitatorClient({ url: requiredEnv('X402_FACILITATOR_URL') }),
  payTo,
});

export const handler = handle(app);
