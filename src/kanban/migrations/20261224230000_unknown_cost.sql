-- Custo que nenhuma IA informou é desconhecido, não zero (agy e Codex não informam). Não edite depois de aplicada.
alter table kanban.cards alter column cost_usd drop not null, alter column cost_usd drop default;
