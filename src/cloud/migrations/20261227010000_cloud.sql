-- Contas de provedores de nuvem, qual máquina do painel é qual máquina lá, e o que se pediu a cada uma.
create table cloud.accounts (
  tenant_id uuid not null, id uuid not null,
  provider text not null check (provider in ('hostinger', 'magalu', 'aws-ec2', 'aws-lightsail', 'azure', 'google')),
  name text not null check (length(name) between 1 and 60),
  secret text not null, -- cifrado com secret.key, preso a esta instalação, a esta conta e a este provedor
  tail text not null check (length(tail) <= 8), can jsonb not null default '{}',
  saved_at timestamptz not null default now(), expires_at timestamptz, refused_at timestamptz,
  warned integer, -- o último aviso de validade já dado: 30, 7, 1 ou 0
  primary key (tenant_id, id)
);
-- Uma pessoa confirmou cada vínculo. O que vale é o uid, que é da máquina física: nome e IP são reaproveitados.
create table cloud.links (
  tenant_id uuid not null, machine text not null, account_id uuid not null, provider text not null, ref text not null, uid text not null,
  region text, name text not null, ips text[] not null default '{}',
  by_ip boolean not null default false, -- a sugestão veio do IP: ele também é conferido antes de cada ação
  linked_by text, linked_at timestamptz not null default now(),
  started_at timestamptz, -- a última vez que o OTG a ligou com a chave de agora
  primary key (tenant_id, machine), unique (tenant_id, provider, uid),
  foreign key (tenant_id, account_id) references cloud.accounts on delete cascade
);
-- Marcas que grudam: onde o intermediador está, de que máquinas o painel depende e quais são de produção.
-- subject: "machine:<id>" ou "<provedor>:<uid>", para a marca sobreviver a outro vínculo e a outro OTG na mesma máquina.
create table cloud.marks (
  tenant_id uuid not null, subject text not null, kind text not null check (kind in ('relay', 'needed', 'production')),
  why text, at timestamptz not null default now(), primary key (tenant_id, subject, kind)
);
-- A linha é gravada antes da chamada ao provedor, e o relay que volta de uma queda só a acompanha.
create table cloud.actions (
  tenant_id uuid not null, id uuid not null, machine text not null, subject text not null, action text not null check (action in ('start', 'stop', 'restart')),
  via text not null check (via in ('system', 'provider')),
  state text not null check (state in ('waiting', 'preparing', 'asked', 'machine', 'otg', 'done', 'failed', 'late')),
  by_kind text not null check (by_kind in ('person', 'idle', 'schedule', 'wake')), by_id text, by_name text, credential text,
  at timestamptz not null default now(), called_at timestamptz, ended_at timestamptz, until timestamptz,
  boot text, -- a partida em que ela estava: outra prova que ela reiniciou
  follow text, why jsonb, details jsonb not null default '{}',
  primary key (tenant_id, id)
);
create unique index actions_open on cloud.actions (tenant_id, subject) where state in ('waiting', 'preparing', 'asked', 'machine', 'otg');
create index actions_recent on cloud.actions (tenant_id, machine, at desc);
-- O console que some quando a máquina para. Fica 7 dias.
create table cloud.consoles (
  tenant_id uuid not null, subject text not null, at timestamptz not null, body text not null, cut boolean not null default false, primary key (tenant_id, subject)
);
create table cloud.settings (
  tenant_id uuid not null, name text not null, value jsonb not null, updated_at timestamptz not null default now(), primary key (tenant_id, name)
);

do $$ declare name text; begin
  for name in select tablename from pg_tables where schemaname = 'cloud' and tablename <> 'schema_migrations' loop
    execute format('alter table cloud.%I enable row level security', name);
    execute format('alter table cloud.%I force row level security', name);
    execute format('create policy tenant_isolation on cloud.%I using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', name);
  end loop;
end $$;
