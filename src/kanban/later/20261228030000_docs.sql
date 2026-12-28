-- Documentação junto com cada card: ligada também nos projetos que já existem. O card guarda o que o motor viu no diff. Não edite depois de aplicada.
alter table kanban.projects add column docs text not null default 'card' check (docs in ('card', 'off'));
alter table kanban.cards add column docs jsonb;
