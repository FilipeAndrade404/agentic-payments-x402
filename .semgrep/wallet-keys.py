# Fixture for `semgrep --test .semgrep/`: each `ruleid:` line must match, each `ok:` must not.
import os

from eth_account import Account

# ruleid: wallet-private-key-from-env-python
key = os.environ["BUYER_PRIVATE_KEY"]

# ruleid: wallet-private-key-from-env-python
seed = os.getenv("WALLET_SEED_PHRASE")

# ok: wallet-private-key-from-env-python
key_id = os.environ["WALLET_KMS_KEY_ID"]

# ruleid: wallet-local-signer-python
account = Account.from_key(key)
