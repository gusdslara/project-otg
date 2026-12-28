-- O caderno de nomes: o que o OTG criou no DNS, o que uma IA pediu, e onde cada máquina atende.
create table names.records (
  tenant_id uuid not null, id uuid not null,
  zone text not null, name text not null, type text not null check (type in ('A', 'AAAA', 'CNAME')), value text not null, -- como o OTG escreveu: é o que autoriza mudar ou apagar
  machine text, project text, card text,
  by_kind text not null check (by_kind in ('person', 'ai', 'otg')), by_id text, by_name text, at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, zone, name, type, value)
);
create table names.requests (
  tenant_id uuid not null, id uuid not null, card text not null, project text not null, machine text not null,
  zone text not null, name text not null, type text not null check (type in ('A', 'AAAA')), value text not null,
  reason text not null check (length(reason) <= 500), -- o texto da IA, mostrado à parte
  fence bigint not null, -- a reserva em que pediu: pedir de novo em outra é ter sido retomada sem a aprovação
  state text not null check (state in ('waiting', 'done', 'denied')), at timestamptz not null default now(), ended_at timestamptz, ended_by text,
  primary key (tenant_id, id)
);
create index requests_card on names.requests (tenant_id, card);
create index requests_recent on names.requests (tenant_id, project, at desc);
create index requests_waiting on names.requests (tenant_id, at) where state = 'waiting';
-- O que uma pessoa confirmou de cada máquina: o IP e o prefixo dos endereços de dev.
create table names.places (
  tenant_id uuid not null, machine text not null, address text, dev_zone text, dev_prefix text, wildcard boolean not null default false,
  auto boolean not null default false, -- os nomes desta máquina mudam sozinhos quando o IP dela muda
  at timestamptz not null default now(), primary key (tenant_id, machine)
);
-- O domínio de cada projeto, dito por quem administra. O endereço do projeto, que quem cuida de cards muda, não serve para isto.
-- by_ai: "Endereço pela IA". Fica aqui, e não no quadro, para o painel poder voltar à 0.3.1 com o mesmo banco.
create table names.projects (
  tenant_id uuid not null, project text not null, zone text, by_ai text not null default 'ask' check (by_ai in ('never', 'ask', 'auto')), at timestamptz not null default now(), primary key (tenant_id, project)
);
create table names.settings (
  tenant_id uuid not null, name text not null, value jsonb not null, updated_at timestamptz not null default now(), primary key (tenant_id, name)
);

do $$ declare name text; begin
  for name in select tablename from pg_tables where schemaname = 'names' and tablename <> 'schema_migrations' loop
    execute format('alter table names.%I enable row level security', name);
    execute format('alter table names.%I force row level security', name);
    execute format('create policy tenant_isolation on names.%I using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', name);
  end loop;
end $$;
