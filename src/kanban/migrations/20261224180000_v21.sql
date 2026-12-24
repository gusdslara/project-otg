-- Contrato v2.1: estado único, progresso, card de sessão, evidências e ambiente de dev. Não edite depois de aplicada.
alter table kanban.projects
  add column dev_enabled boolean not null default false,
  add column dev_branch text not null default 'dev',
  add column dev_deploy_command text,
  add column dev_url text,
  -- O que o PC respondeu sobre cada agente: pode programar, pode revisar e, se não, o motivo.
  add column agents jsonb not null default '{}',
  add constraint projects_dev_complete check (not dev_enabled or (dev_deploy_command is not null and dev_url is not null and dev_branch <> target_branch));

alter table kanban.cards
  add column origin text not null default 'board' check (origin in ('board', 'session')),
  add column title_by text not null default 'user' check (title_by in ('auto', 'ai', 'user')),
  add column environment text not null default 'main' check (environment in ('main', 'dev')),
  -- Último trabalho conhecido da IA: tarefas, o que faz agora e, nos cards de sessão, o estado que o PC informou.
  add column tasks jsonb,
  add column percent integer check (percent between 0 and 100),
  add column doing text,
  add column signal jsonb,
  add column retry_at timestamptz,
  add column situation text,
  add column situation_text text,
  add column situation_at timestamptz,
  add column archived_by text check (archived_by in ('user', 'auto')),
  -- O motor nunca assume um card de sessão, nem com defeito no código.
  add constraint cards_session_never_claimed check (origin = 'board' or (lease_until is null and fence = 0)),
  add constraint cards_session_known check (origin = 'board' or (session_host is not null and session_id is not null));
create unique index cards_by_session on kanban.cards (tenant_id, session_host, session_id) where origin = 'session';

alter table kanban.events add column images jsonb;

alter table kanban.commands add column images jsonb;
alter table kanban.commands drop constraint commands_kind_check;
alter table kanban.commands add constraint commands_kind_check check (kind in ('pause', 'cancel', 'take_over', 'comment', 'message'));

create table kanban.evidence (
  id uuid primary key,
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  card_id uuid not null,
  sha256 text not null,
  mime text not null check (mime in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  width integer not null check (width between 1 and 20000),
  height integer not null check (height between 1 and 20000),
  bytes bytea not null check (octet_length(bytes) <= 1572864),
  thumb bytea check (octet_length(thumb) <= 61440),
  thumb_width integer,
  thumb_height integer,
  round integer not null,
  created_at timestamptz not null,
  unique (tenant_id, id),
  unique (tenant_id, card_id, round, sha256),
  foreign key (tenant_id, card_id) references kanban.cards(tenant_id, id) on delete restrict
);
create index evidence_card on kanban.evidence (tenant_id, card_id);
alter table kanban.evidence enable row level security;
alter table kanban.evidence force row level security;
create policy tenant_isolation on kanban.evidence
  using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
