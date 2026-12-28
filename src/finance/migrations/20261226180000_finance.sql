-- Quanto as máquinas e as assinaturas custam. Dinheiro é sempre um número inteiro de centavos.
-- A máquina é só o identificador, com o nome da época: removê-la do OTG não apaga o que ela custou.
create table finance.items (
  tenant_id uuid not null, id uuid not null default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120), machine text, machine_name text,
  category text not null check (category in ('server', 'domain', 'ai', 'internet', 'software', 'backup', 'maintenance', 'other')),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  recurrence text not null check (recurrence in ('once', 'monthly', 'yearly')),
  starts_on date not null, ends_on date check (ends_on >= starts_on), due_day smallint check (due_day between 1 and 31),
  supplier text, note text, created_at timestamptz not null default now(),
  primary key (tenant_id, id)
);
-- Um preço vale do dia dele em diante. O que valia antes continua escrito.
create table finance.item_prices (
  tenant_id uuid not null, item_id uuid not null, valid_from date not null, cents bigint not null check (cents between 0 and 99999999999),
  primary key (tenant_id, item_id, valid_from), foreign key (tenant_id, item_id) references finance.items on delete cascade
);

create table finance.devices (
  tenant_id uuid not null, id uuid not null default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120), machine text, machine_name text,
  state text not null check (state in ('owned', 'planned')), origin text not null check (origin in ('free', 'bought', 'built')),
  acquired_on date, cents bigint check (cents between 0 and 99999999999), -- nulo: ninguém informou
  currency text not null check (currency ~ '^[A-Z]{3}$'), supplier text, note text, created_at timestamptz not null default now(),
  primary key (tenant_id, id), check (state = 'owned' or machine is null)
);
create unique index devices_machine on finance.devices (tenant_id, machine) where machine is not null;
create table finance.device_parts (
  tenant_id uuid not null, device_id uuid not null, position smallint not null,
  name text not null check (length(name) between 1 and 120), cents bigint not null check (cents between 0 and 99999999999),
  primary key (tenant_id, device_id, position), foreign key (tenant_id, device_id) references finance.devices on delete cascade
);

create table finance.energy (
  tenant_id uuid not null, machine text not null, machine_name text, currency text not null check (currency ~ '^[A-Z]{3}$'), ends_on date,
  primary key (tenant_id, machine)
);
create table finance.energy_rates (
  tenant_id uuid not null, machine text not null, valid_from date not null,
  watts integer not null check (watts between 1 and 100000), hours smallint not null check (hours between 1 and 24),
  tariff integer not null check (tariff between 1 and 100000000), -- décimos de milésimo da moeda por kWh
  primary key (tenant_id, machine, valid_from), foreign key (tenant_id, machine) references finance.energy on delete cascade
);

create table finance.settings (
  tenant_id uuid primary key, base text not null default 'BRL' check (base ~ '^[A-Z]{3}$')
);
-- Informada pelo dono, com a data. O OTG não busca cotação.
create table finance.quotes (
  tenant_id uuid not null, currency text not null check (currency ~ '^[A-Z]{3}$'), micros bigint not null check (micros between 1 and 1000000000000), quoted_on date not null,
  primary key (tenant_id, currency)
);
-- Administrador vê e muda sempre. Aqui fica quem mais entra; quem não está aqui não vê nada.
create table finance.access (
  tenant_id uuid not null, user_id uuid not null, level text not null check (level in ('view', 'manage')),
  primary key (tenant_id, user_id)
);

do $$ declare name text; begin
  for name in select tablename from pg_tables where schemaname = 'finance' and tablename <> 'schema_migrations' loop
    execute format('alter table finance.%I enable row level security', name);
    execute format('alter table finance.%I force row level security', name);
    execute format('create policy tenant_isolation on finance.%I using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', name);
  end loop;
end $$;
