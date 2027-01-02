-- GitHub Projects e issues. source: de onde o card veio, para o ícone e o link; quem não o conhece só não o mostra. Não edite depois de aplicada.
alter table kanban.cards add column source jsonb;

-- Um quadro do GitHub que alguém configurou. mapping: coluna de lá para a daqui. Sem confirmed_at nada o segue. via: a máquina cuja conta o lê, ou "painel".
create table kanban.github_boards (
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  id text not null,
  owner text not null,
  number integer not null,
  title text not null,
  url text not null,
  via text not null,
  mapping jsonb not null default '{}',
  starts boolean not null default false,
  sync boolean not null default true,
  confirmed_at timestamptz,
  synced_at timestamptz,
  problem jsonb,
  retry_at timestamptz,
  primary key (tenant_id, id)
);

-- O mesmo trabalho: um conteúdo do GitHub (issue, PR ou rascunho) tem no máximo um card. hash: do texto que foi copiado.
create table kanban.github_links (
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  card_id uuid not null,
  content_id text not null,
  via text not null,
  hash text not null,
  state text not null default 'open',
  changed boolean not null default false,
  primary key (tenant_id, card_id),
  unique (tenant_id, content_id),
  foreign key (tenant_id, card_id) references kanban.cards(tenant_id, id) on delete cascade
);

-- Onde esse conteúdo está em cada quadro, e o que cada lado tinha na última vez em que foram comparados.
create table kanban.github_items (
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  board_id text not null,
  item_id text not null,
  card_id uuid not null,
  option_id text,
  board_column text not null,
  note text,
  primary key (tenant_id, item_id),
  foreign key (tenant_id, card_id) references kanban.github_links(tenant_id, card_id) on delete cascade,
  foreign key (tenant_id, board_id) references kanban.github_boards(tenant_id, id) on delete cascade
);
create index github_items_board on kanban.github_items (tenant_id, board_id);
create index github_items_card on kanban.github_items (tenant_id, card_id);

-- O que foi decidido de uma issue, e a pré-análise dela. Só existe linha para a issue em que alguém, ou a IA, mexeu.
create table kanban.github_issues (
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  id text not null,
  project_id uuid not null,
  issue jsonb not null,
  decision text check (decision in ('ignored', 'closed')),
  decided_at timestamptz,
  decided_by text,
  answered_at timestamptz,
  analysis jsonb,
  primary key (tenant_id, id),
  foreign key (tenant_id, project_id) references kanban.projects(tenant_id, id) on delete cascade
);
create index github_issues_project on kanban.github_issues (tenant_id, project_id);

-- analyze: as issues novas deste projeto passam sozinhas pela pré-análise, a partir de "since".
create table kanban.github_projects (
  tenant_id uuid not null references kanban.tenants(id) on delete restrict,
  project_id uuid not null,
  analyze_new boolean not null default false,
  since timestamptz,
  agent jsonb,
  primary key (tenant_id, project_id),
  foreign key (tenant_id, project_id) references kanban.projects(tenant_id, id) on delete cascade
);

do $$
declare name text;
begin
  foreach name in array array['github_boards', 'github_links', 'github_items', 'github_issues', 'github_projects'] loop
    execute format('alter table kanban.%I enable row level security', name);
    execute format('alter table kanban.%I force row level security', name);
    execute format('create policy tenant_isolation on kanban.%I using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', name);
  end loop;
end $$;
