import pytest
from strands.tools.executors import SequentialToolExecutor

from tests.conftest import TASK, FakeLambda
from wallet_client import WalletClient


def test_the_agent_runs_one_tool_at_a_time(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BEDROCK_MODEL_ID", "us.anthropic.claude-haiku-4-5-20251001-v1:0")
    monkeypatch.setenv("AWS_REGION", "us-east-1")
    import app  # needs the environment above

    agent = app.build_agent(WalletClient(FakeLambda(), "fn", TASK))
    assert isinstance(agent.tool_executor, SequentialToolExecutor)
    assert sorted(agent.tool_names) == [
        "comparar_lojas",
        "comprar_cotacao_frete",
        "comprar_cupons_divulgados",
        "comprar_melhor_cupom",
        "ver_ofertas",
        "ver_vitrine",
    ]
