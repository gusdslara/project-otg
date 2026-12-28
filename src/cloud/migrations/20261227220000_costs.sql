-- O gasto medido pelos provedores, por conta e por mês. A conta desconectada some, o que ela custou fica.
create table cloud.costs (
  tenant_id uuid not null, account_id uuid not null, month date not null check (extract(day from month) = 1), provider text not null, source text not null,
  through date not null, -- o último dia que a consulta cobriu
  at timestamptz not null default now(), closed boolean not null default false, -- lido de novo depois que o mês acabou de fechar
  machines text[] not null default '{}', -- as vinculadas à conta quando se leu
  primary key (tenant_id, account_id, month)
);
create table cloud.cost_rows (
  tenant_id uuid not null, account_id uuid not null, month date not null, position integer not null,
  whose text not null, -- a mesma conta lá, conectada duas vezes aqui, tem o mesmo; é um resumo, e não o número dela
  uid text, machine text, service text, currency text not null check (currency ~ '^[A-Z]{3}$'), amount numeric not null, -- com todas as casas: só se arredonda na soma
  primary key (tenant_id, account_id, month, position), foreign key (tenant_id, account_id, month) references cloud.costs on delete cascade
);
-- O que o provedor cobraria pelo mês inteiro. É só sugestão: nunca entra em total.
create table cloud.cost_prices (
  tenant_id uuid not null, account_id uuid not null, uid text not null, kind text not null check (kind in ('plan', 'list')), currency text not null check (currency ~ '^[A-Z]{3}$'),
  cents bigint not null check (cents >= 0), renewal bigint check (renewal >= 0), renews_on date, at timestamptz not null default now(),
  primary key (tenant_id, account_id, uid), foreign key (tenant_id, account_id) references cloud.accounts on delete cascade
);
-- A vez de cada conta, uma por dia. É por aqui que dois intermediadores, ou um que reiniciou, não perguntam de novo.
create table cloud.cost_turns (
  tenant_id uuid not null, account_id uuid not null, day date not null, at timestamptz not null default now(), problem text,
  primary key (tenant_id, account_id), foreign key (tenant_id, account_id) references cloud.accounts on delete cascade
);

do $$ declare name text; begin
  foreach name in array array['costs', 'cost_rows', 'cost_prices', 'cost_turns'] loop
    execute format('alter table cloud.%I enable row level security', name);
    execute format('alter table cloud.%I force row level security', name);
    execute format('create policy tenant_isolation on cloud.%I using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', name);
  end loop;
end $$;
