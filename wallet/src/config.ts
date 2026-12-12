import type { Address } from 'viem';

/** Base Sepolia in CAIP-2. The wallet pays on this network only (test USDC, no real money). */
export const NETWORK = 'eip155:84532';
export const CHAIN_ID = 84532;

/** USDC on Base Sepolia (6 decimals: 10000 = 0.01 USDC). */
export const USDC_ADDRESS: Address = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

/** Longest validity the wallet accepts for a signed authorization. */
export const MAX_TIMEOUT_SECONDS = 600;

/** EIP-3009 typed data, the only thing the wallet's key ever signs. */
export const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: 'from', type: 'address' },
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'validAfter', type: 'uint256' },
    { name: 'validBefore', type: 'uint256' },
    { name: 'nonce', type: 'bytes32' },
  ],
} as const;
