/** Why the wallet refused to pay. Every value means nothing was signed. */
export type BlockReason =
  | 'invalid_request'
  | 'invalid_payment_required'
  | 'network_mismatch'
  | 'asset_mismatch'
  | 'pay_to_mismatch'
  | 'invalid_amount'
  | 'unsupported_payment'
  | 'task_not_found'
  | 'purchases_disabled'
  | 'insufficient_budget'
  | 'signature_mismatch';

/**
 * A payment the wallet refused before signing. The message is safe to show to the agent and the
 * user: it never carries a key, a signature or a stack trace.
 */
export class PaymentBlocked extends Error {
  constructor(
    readonly reason: BlockReason,
    message: string,
  ) {
    super(message);
    this.name = 'PaymentBlocked';
  }
}
