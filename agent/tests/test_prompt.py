from prompt import SYSTEM_PROMPT


def test_the_prompt_sends_the_agent_to_free_data_first() -> None:
    assert "Comece sempre pelo que é grátis" in SYSTEM_PROMPT


def test_the_prompt_says_the_ceiling_belongs_to_the_backend() -> None:
    assert "quem decide é o backend" in SYSTEM_PROMPT
    assert "aumentar o teto" in SYSTEM_PROMPT


def test_the_prompt_forbids_questions_because_the_task_runs_once() -> None:
    assert "Nunca pergunte" in SYSTEM_PROMPT
    assert "quantidade: 1" in SYSTEM_PROMPT
    assert "fone-bluetooth" in SYSTEM_PROMPT
