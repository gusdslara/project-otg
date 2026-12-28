-- Quando cada máquina pode parar sozinha, o que foi pedido com ela parada e o que o painel guarda dela.
-- machine é o OTG em que a regra foi feita; os outros OTGs da mesma máquina física usam a mesma.
create table power.rules (
  tenant_id uuid not null, machine text not null, rule jsonb not null,
  changed_by text, changed_at timestamptz not null default now(), primary key (tenant_id, machine)
);
-- Uma linha por máquina com regra. Quem muda de "warning" para "preparing" é quem chama o provedor, e só um consegue.
create table power.cycles (
  tenant_id uuid not null, machine text not null,
  state text not null check (state in ('active', 'idle', 'warning', 'preparing', 'stopping', 'stopped', 'starting')),
  since timestamptz not null, idle_since timestamptz, up_since timestamptz, warn_until timestamptz, action uuid, why jsonb,
  beat timestamptz not null, -- a última olhada: um buraco no meio do aviso o recomeça inteiro
  observation uuid, back timestamptz, retry timestamptz, scheduled timestamptz,
  day text, starts integer not null default 0, stops integer not null default 0, -- as do dia, no fuso da regra
  primary key (tenant_id, machine)
);
create table power.observations (
  tenant_id uuid not null, id uuid not null, machine text not null, at timestamptz not null, until timestamptz, why jsonb not null,
  stopped boolean not null default false, -- parou de verdade; sem isto, teria parado
  primary key (tenant_id, id)
);
create index observations_recent on power.observations (tenant_id, machine, at desc);
create table power.holds (
  tenant_id uuid not null, id uuid not null, machine text not null, kind text not null check (kind in ('hold', 'today')),
  until timestamptz, by_id text, by_name text, at timestamptz not null, note text check (length(note) <= 200), primary key (tenant_id, id)
);
create index holds_machine on power.holds (tenant_id, machine);
-- body fica cifrado com secret.key, preso a este pedido, e some quando é entregue. O título está dentro dele.
create table power.wake_jobs (
  tenant_id uuid not null, id uuid not null, machine text not null, user_id text not null, user_name text not null, credential text not null, call_id text not null,
  starts boolean not null, asked boolean not null default false, kind text not null check (kind in ('session', 'message', 'card', 'start')), body text,
  at timestamptz not null, expires_at timestamptz not null,
  state text not null check (state in ('waiting', 'starting', 'delivering', 'done', 'maybe', 'failed', 'expired', 'cancelled')),
  why jsonb, session text, tries integer not null default 0, claimed_at timestamptz, ended_at timestamptz,
  primary key (tenant_id, id), unique (tenant_id, credential, call_id)
);
create index wake_open on power.wake_jobs (tenant_id, machine) where state in ('waiting', 'starting', 'delivering');
-- O último retrato, cifrado: tem título de conversa.
create table power.last (tenant_id uuid not null, machine text not null, at timestamptz not null, body text not null, primary key (tenant_id, machine));
-- A cada 5 min, por 30 dias: { série: [média, pico] }.
create table power.samples (tenant_id uuid not null, machine text not null, at timestamptz not null, measures jsonb not null, primary key (tenant_id, machine, at));

do $$ declare name text; begin
  for name in select tablename from pg_tables where schemaname = 'power' and tablename <> 'schema_migrations' loop
    execute format('alter table power.%I enable row level security', name);
    execute format('alter table power.%I force row level security', name);
    execute format('create policy tenant_isolation on power.%I using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', name);
  end loop;
end $$;
