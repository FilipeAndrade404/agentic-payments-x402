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


def test_the_prompt_ends_the_answer_with_a_fixed_choice_line_for_the_kpi() -> None:
    # seller/src/kpi.ts reads this line to measure the average final cost per order.
    assert '"Loja escolhida: A"' in SYSTEM_PROMPT


def test_the_prompt_plans_the_budget_one_purchase_at_a_time() -> None:
    assert "saldoDisponivelUsdc" in SYSTEM_PROMPT
    assert "uma compra paga por vez" in SYSTEM_PROMPT
    assert "Nunca suponha frete grátis" in SYSTEM_PROMPT


def test_the_model_never_does_the_sums() -> None:
    # The arithmetic slips of the first KPI runs (quantities, coupon rules) are why the comparison
    # is a deterministic tool.
    assert "Nunca faça contas de cabeça" in SYSTEM_PROMPT
    assert "compre exatamente essa consulta" in SYSTEM_PROMPT
    assert "decisao.lojaEscolhida" in SYSTEM_PROMPT


def test_free_data_questions_spend_nothing() -> None:
    assert "responda com ver_vitrine e não compre" in SYSTEM_PROMPT


def test_the_store_coupon_is_bought_only_on_request() -> None:
    assert "comprar_melhor_cupom só quando o cliente pedir" in SYSTEM_PROMPT
