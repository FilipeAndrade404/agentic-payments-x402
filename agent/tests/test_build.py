from pathlib import Path

from build import MODULES

AGENT = Path(__file__).resolve().parent.parent


def test_every_agent_module_goes_into_the_runtime_zip() -> None:
    # A module left out of MODULES only fails on AWS, at import time.
    modules = {path.name for path in AGENT.glob("*.py")} - {"build.py"}
    assert set(MODULES) == modules
