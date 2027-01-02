-- Quem falou por último em cada conversa, para uma frente aberta por ela agir com as permissões dessa pessoa. credential é o hash do login, nunca o
-- segredo, e é conferida de novo a cada uso: um login encerrado não abre mais nada.
create table team.speakers (
  tenant_id uuid not null, machine text not null, session text not null, credential text not null, user_id text not null, at timestamptz not null default now(),
  primary key (tenant_id, machine, session)
);
-- Cada trabalho dividido, com quem o pediu. machine e session são da conversa que dividiu.
create table team.teams (
  tenant_id uuid not null, machine text not null, id text not null, session text not null, credential text not null, user_id text not null, at timestamptz not null default now(),
  primary key (tenant_id, machine, id)
);
create index teams_by_session on team.teams (tenant_id, machine, session);
-- Para onde foi cada tentativa de uma frente. Escrito antes de a máquina ouvir o pedido: repetido, ele volta para a mesma.
create table team.places (
  tenant_id uuid not null, machine text not null, run text not null, team text not null, target text not null, session text, at timestamptz not null default now(),
  primary key (tenant_id, machine, run), foreign key (tenant_id, machine, team) references team.teams (tenant_id, machine, id) on delete cascade
);
create index places_by_team on team.places (tenant_id, machine, team);

alter table team.speakers enable row level security;
alter table team.speakers force row level security;
create policy tenant_isolation on team.speakers using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
alter table team.teams enable row level security;
alter table team.teams force row level security;
create policy tenant_isolation on team.teams using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
alter table team.places enable row level security;
alter table team.places force row level security;
create policy tenant_isolation on team.places using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
