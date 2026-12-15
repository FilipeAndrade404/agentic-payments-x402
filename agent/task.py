"""Runs one buyer task: validates what the backend sent, runs the agent, reports the spend."""

import logging
import re
from collections.abc import Awaitable, Callable
from typing import Any

from wallet_client import WalletClient, format_usdc

logger = logging.getLogger(__name__)

TASK_ID = re.compile(r"^[A-Za-z0-9-]{8,64}$")
MAX_QUESTION = 500

# Builds the agent for a wallet bound to one task and returns a coroutine that answers a question.
AgentFactory = Callable[[WalletClient], Callable[[str], Awaitable[str]]]
WalletFactory = Callable[[str], WalletClient]


def parse_payload(payload: object) -> tuple[str, str]:
    if not isinstance(payload, dict):
        raise ValueError("payload inválido")
    task_id = payload.get("taskId")
    question = payload.get("pergunta")
    if not isinstance(task_id, str) or not TASK_ID.fullmatch(task_id):
        raise ValueError("taskId inválido")
    if not isinstance(question, str) or not 3 <= len(question.strip()) <= MAX_QUESTION:
        raise ValueError("pergunta inválida")
    return task_id, question.strip()


async def run_task(
    payload: object, wallet_factory: WalletFactory, agent_factory: AgentFactory
) -> dict[str, Any]:
    try:
        task_id, question = parse_payload(payload)
    except ValueError as error:
        return {"status": "FALHOU", "erro": str(error), "gastoUsdc": "0"}

    wallet = wallet_factory(task_id)
    try:
        answer = await agent_factory(wallet)(question)
    except Exception as error:  # the backend gets a status, never a stack trace
        logger.error("Agent failed for a task (%s)", type(error).__name__)
        return {
            "status": "FALHOU",
            "erro": "o agente não conseguiu concluir a tarefa",
            "gastoUsdc": format_usdc(wallet.spent_micro),
            "compras": purchases(wallet),
        }
    return {
        "status": "CONCLUIDA",
        "resposta": answer,
        "gastoUsdc": format_usdc(wallet.spent_micro),
        "compras": purchases(wallet),
    }


def purchases(wallet: WalletClient) -> list[dict[str, str]]:
    report = []
    for item in wallet.purchases:
        line = {
            "rota": item.path,
            "status": item.status,
            "gastoUsdc": format_usdc(item.spent_micro),
        }
        if item.transaction:
            line["transacao"] = item.transaction
        report.append(line)
    return report
