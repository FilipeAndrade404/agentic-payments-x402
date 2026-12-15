"""Calls the buyer wallet Lambda for one task.

The task id is fixed when the client is created, from the payload the backend sends. The model
never sees it and cannot pass another one, a ceiling, a price or a recipient: the wallet request
carries only the task, the seller path, the method and the body.
"""

import asyncio
import json
import logging
import re
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from typing import Any, Protocol

from botocore.exceptions import BotoCoreError, ClientError

logger = logging.getLogger(__name__)

MICRO = Decimal(1_000_000)
TX_HASH = re.compile(r"^0x[0-9a-fA-F]{64}$")


class LambdaInvoker(Protocol):
    def invoke(self, **kwargs: object) -> dict[str, Any]: ...


def to_micro(amount: object) -> int:
    """'0.03' -> 30000. Anything unreadable counts as zero."""
    try:
        value = Decimal(str(amount))
    except InvalidOperation:
        return 0
    if not value.is_finite() or value < 0:
        return 0
    return int(value * MICRO)


def format_usdc(micro: int) -> str:
    """30000 -> '0.03'"""
    text = f"{Decimal(micro) / MICRO:.6f}".rstrip("0").rstrip(".")
    return text or "0"


@dataclass
class Purchase:
    path: str
    status: str
    spent_micro: int
    # Hash of the settlement on Base Sepolia, only for a paid purchase. Kept for the report, never
    # shown to the model: it changes no decision.
    transaction: str = ""


@dataclass
class WalletClient:
    lambda_client: LambdaInvoker
    function_name: str
    task_id: str
    purchases: list[Purchase] = field(default_factory=list)
    # Wallet calls of one task never overlap, even if the model asks for several tools at once:
    # each purchase sees the balance left by the previous one, and the facilitator never gets two
    # settlements of this wallet at the same time.
    _turn: asyncio.Lock = field(default_factory=asyncio.Lock, repr=False)

    @property
    def spent_micro(self) -> int:
        """Paid plus pending: a pending payment may have settled, so it counts."""
        return sum(purchase.spent_micro for purchase in self.purchases)

    async def call(self, path: str, method: str, body: dict[str, Any] | None = None) -> dict:
        request: dict[str, Any] = {"taskId": self.task_id, "path": path, "method": method}
        if body is not None:
            request["body"] = body
        try:
            async with self._turn:
                outcome = await asyncio.to_thread(self._invoke, request)
        except (BotoCoreError, ClientError, OSError, ValueError) as error:
            logger.warning("Wallet call to %s failed (%s)", path, type(error).__name__)
            # We cannot know whether a payment happened, so the agent must not retry it.
            return {
                "status": "erro",
                "mensagem": "Carteira indisponível; o resultado é incerto. Não repita esta compra.",
            }

        status = str(outcome.get("status", "erro"))
        spent = to_micro(outcome.get("spent")) if status in ("paid", "pending") else 0
        if status != "free":
            transaction = outcome.get("transaction") if status == "paid" else None
            self.purchases.append(
                Purchase(
                    path=path,
                    status=status,
                    spent_micro=spent,
                    transaction=transaction if is_tx_hash(transaction) else "",
                )
            )
        return summarize(outcome)

    def _invoke(self, request: dict[str, Any]) -> dict:
        response = self.lambda_client.invoke(
            FunctionName=self.function_name,
            InvocationType="RequestResponse",
            Payload=json.dumps(request).encode("utf-8"),
        )
        with response["Payload"] as payload:
            if response.get("FunctionError") or response.get("StatusCode") != 200:
                raise ValueError("wallet Lambda failed")
            result = json.load(payload)
        if not isinstance(result, dict):
            raise ValueError("wallet returned something that is not an object")
        return result


def is_tx_hash(value: object) -> bool:
    return isinstance(value, str) and TX_HASH.fullmatch(value) is not None


def summarize(outcome: dict) -> dict:
    """What the model sees: the data and what it cost, without internal fields.

    No balance: the model does not see the ceiling or what is left of it. It tries the purchase
    that can change the answer and the backend decides; a purchase that does not fit comes back
    as blocked before signing (the evidence the challenge asks for). With the balance in view,
    the model skipped that purchase on its own and the backend never had to block it."""
    keep = ("status", "httpStatus", "data", "spent", "reason", "message")
    return {key: outcome[key] for key in keep if key in outcome}
