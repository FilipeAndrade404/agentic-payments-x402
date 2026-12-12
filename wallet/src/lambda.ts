import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetPublicKeyCommand, KMSClient, SignCommand } from '@aws-sdk/client-kms';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { PaymentBlocked } from './errors.js';
import { DynamoBudgetStore } from './ledger.js';
import { purchase } from './pay.js';
import type { KmsPort } from './kms-signer.js';
import { parsePurchaseRequest } from './request.js';
import { cachedKmsAddress } from './wallet-address.js';

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

// Key IDs, table name and seller URL only: no secret is configured anywhere.
const walletKeyId = requiredEnv('WALLET_KEY_ID');
const sellerKeyId = requiredEnv('SELLER_WALLET_KEY_ID');
const sellerBaseUrl = new URL(requiredEnv('SELLER_API_URL'));
const tableName = requiredEnv('LEDGER_TABLE');

const kmsClient = new KMSClient({});
const kms: KmsPort = {
  async getPublicKey(keyId) {
    const { PublicKey } = await kmsClient.send(new GetPublicKeyCommand({ KeyId: keyId }));
    if (!PublicKey) throw new Error('KMS returned no public key');
    return PublicKey;
  },
  async sign(keyId, digest) {
    const { Signature } = await kmsClient.send(
      new SignCommand({
        KeyId: keyId,
        Message: digest,
        MessageType: 'DIGEST',
        SigningAlgorithm: 'ECDSA_SHA_256',
      }),
    );
    if (!Signature) throw new Error('KMS returned no signature');
    return Signature;
  },
};

const ledger = new DynamoBudgetStore(
  DynamoDBDocumentClient.from(new DynamoDBClient({})),
  tableName,
);
const walletAddress = cachedKmsAddress(walletKeyId, (id) => kms.getPublicKey(id));
const sellerPayTo = cachedKmsAddress(sellerKeyId, (id) => kms.getPublicKey(id));

/** Invoked by the buyer agent (IAM `lambda:InvokeFunction`), never from the internet. */
export const handler = async (event: unknown) => {
  let request;
  try {
    request = parsePurchaseRequest(event);
  } catch (error) {
    if (error instanceof PaymentBlocked) {
      return { status: 'blocked', reason: error.reason, message: error.message, spent: '0' };
    }
    throw error;
  }
  return purchase(
    {
      ledger,
      kms,
      keyId: walletKeyId,
      walletAddress,
      sellerPayTo,
      sellerBaseUrl,
      fetch,
      newPaymentId: randomUUID,
    },
    request,
  );
};
