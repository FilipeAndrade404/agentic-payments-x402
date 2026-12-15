"""AgentCore Runtime entrypoint of the buyer agent."""

import os

import boto3
from bedrock_agentcore import BedrockAgentCoreApp
from botocore.config import Config
from strands import Agent
from strands.agent.conversation_manager import NullConversationManager
from strands.models import BedrockModel
from strands.tools.executors import SequentialToolExecutor

from prompt import SYSTEM_PROMPT
from shopping_tools import shopping_tools
from task import run_task
from wallet_client import WalletClient

REGION = os.environ.get("AWS_REGION", "us-east-1")

app = BedrockAgentCoreApp()

# One attempt and short timeouts: a retried payment call is exactly what we must avoid.
lambda_client = boto3.client(
    "lambda",
    region_name=REGION,
    config=Config(connect_timeout=3, read_timeout=40, retries={"total_max_attempts": 1}),
)


def wallet_for(task_id: str) -> WalletClient:
    return WalletClient(lambda_client, os.environ["WALLET_FUNCTION_NAME"], task_id)


def build_agent(wallet: WalletClient) -> Agent:
    return Agent(
        model=BedrockModel(model_id=os.environ["BEDROCK_MODEL_ID"], region_name=REGION),
        system_prompt=SYSTEM_PROMPT,
        tools=shopping_tools(wallet),
        conversation_manager=NullConversationManager(),
        callback_handler=None,
        # One tool at a time: the agent sees the balance after each purchase before choosing the
        # next one, instead of firing three purchases that the ceiling can only partly cover.
        tool_executor=SequentialToolExecutor(),
    )


def agent_for(wallet: WalletClient):  # noqa: ANN201 - Strands returns its own result type
    agent = build_agent(wallet)

    async def answer(question: str) -> str:
        result = await agent.invoke_async(question)
        return str(result).strip()

    return answer


@app.entrypoint
async def invoke(payload: dict) -> dict:
    return await run_task(payload, wallet_for, agent_for)


if __name__ == "__main__":
    app.run()
