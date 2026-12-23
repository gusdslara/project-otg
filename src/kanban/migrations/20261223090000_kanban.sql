-- Kanban do Project OTG. Não edite depois de aplicada: crie outra migration.
create table kanban.tenants (
  id uuid primary key,
  slug text not null unique,
  epoch uuid not null default gen_random_uuid(),
  seq bigint not null default 0,
  card_number bigint not null default 0,
  paused boolean not null default false,
  paused_reason text,
  per_host integer not null default 3 check (per_host between 1 and 20),
  created_at timestamptz not null default now()
);

create table kanban.projects (
  id uuid primary key,
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  host text not null,
  path text not null,
  name text not null,
  repo text,
  available boolean not null default true,
  enabled boolean not null default false,
  paused_reason text,
  target_branch text not null default 'main',
  test_command text,
  deploy_command text,
  url text,
  detected_url text,
  detected_test text,
  auto_start boolean not null default false,
  auto_review boolean not null default false,
  auto_publish boolean not null default false,
  coder jsonb not null,
  reviewer jsonb not null,
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  max_minutes integer not null default 90 check (max_minutes between 1 and 1440),
  budget_usd numeric(12, 4) check (budget_usd > 0),
  failed_cards jsonb not null default '[]',
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, host, path)
);

create table kanban.cards (
  id uuid primary key,
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  number bigint not null,
  version integer not null default 1,
  title text not null,
  spec text not null default '',
  acceptance jsonb not null default '[]',
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  board_column text not null check (board_column in ('ideas', 'todo', 'coding', 'ready', 'review', 'delivered')),
  stage text not null check (stage in ('idle', 'queued', 'preparing', 'coding', 'testing', 'opening_pr', 'waiting_review', 'reviewing',
    'merging', 'waiting_publish', 'publishing', 'checking', 'done')),
  flag text check (flag in ('needs_you', 'paused', 'failed')),
  flag_reason text,
  hold text,
  hold_key text,
  approvals jsonb not null default '[]',
  position double precision not null,
  project_id uuid not null,
  coder jsonb,
  reviewer jsonb,
  auto_review boolean,
  auto_publish boolean,
  attempt integer not null default 0,
  session_host text,
  session_id text,
  review_session text,
  branch text,
  worktree text,
  pr jsonb,
  tests jsonb,
  review jsonb,
  deployment jsonb,
  url text,
  cost_usd numeric(12, 4) not null default 0,
  snapshot jsonb,
  content_version integer not null default 1,
  run_version integer not null default 0,
  round integer not null default 0,
  cycle integer not null default 1,
  released boolean not null default false,
  publish_requested boolean not null default false,
  fence bigint not null default 0,
  lease_until timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  archived_at timestamptz,
  unique (tenant_id, id),
  unique (tenant_id, number),
  foreign key (tenant_id, project_id) references kanban.projects(tenant_id, id) on delete restrict
);
create index cards_board on kanban.cards (tenant_id, board_column, position) where archived_at is null;
create index cards_project on kanban.cards (tenant_id, project_id);
create index cards_lease on kanban.cards (tenant_id, lease_until) where lease_until is not null;

create table kanban.events (
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  card_id uuid not null,
  seq bigint not null,
  key text,
  author text not null check (author in ('user', 'coder', 'reviewer', 'system')),
  kind text not null,
  text text not null,
  url text,
  important boolean not null default false,
  at timestamptz not null,
  primary key (tenant_id, seq),
  unique (tenant_id, card_id, key),
  foreign key (tenant_id, card_id) references kanban.cards(tenant_id, id) on delete restrict
);
create index events_card on kanban.events (tenant_id, card_id, seq);

-- Fila do tempo real: guarda só o trecho recente, para retomar depois de uma reconexão.
create table kanban.feed (
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  seq bigint not null,
  payload jsonb not null,
  primary key (tenant_id, seq)
);

create table kanban.commands (
  id uuid primary key,
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  seq bigint generated always as identity,
  host text not null,
  card_id uuid not null,
  kind text not null check (kind in ('pause', 'cancel', 'take_over', 'comment')),
  text text,
  created_at timestamptz not null,
  done_at timestamptz,
  foreign key (tenant_id, card_id) references kanban.cards(tenant_id, id) on delete restrict
);
create index commands_pending on kanban.commands (tenant_id, host, seq) where done_at is null;
create index commands_card on kanban.commands (tenant_id, card_id);

create table kanban.operations (
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  key text not null,
  fingerprint text not null,
  status integer,
  body jsonb,
  at timestamptz not null,
  primary key (tenant_id, key)
);
create index operations_at on kanban.operations (tenant_id, at);

alter table kanban.tenants enable row level security;
alter table kanban.tenants force row level security;
create policy tenant_isolation on kanban.tenants
  using (id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  with check (id = nullif(current_setting('app.tenant_id', true), '')::uuid);

do $$
declare name text;
begin
  foreach name in array array['projects', 'cards', 'events', 'feed', 'commands', 'operations'] loop
    execute format('alter table kanban.%I enable row level security', name);
    execute format('alter table kanban.%I force row level security', name);
    execute format('create policy tenant_isolation on kanban.%I using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', name);
  end loop;
end $$;
