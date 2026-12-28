-- O nome que diz de quem é o gasto: outra ligação da mesma fatura pode saber de que máquina ele é.
alter table cloud.cost_rows add column tag text;
-- O último mês que a conta pediu, e os que não deram certo, com o dia: um mês que não se lê não segura os outros.
alter table cloud.cost_turns add column month date, add column failed jsonb not null default '{}';
-- Que faturas cada conta lê, mesmo sem poder ver o gasto. É o mesmo resumo de cost_rows.whose.
create table cloud.cost_bills (
  tenant_id uuid not null, account_id uuid not null, day date not null, at timestamptz not null default now(), whose text[] not null default '{}',
  primary key (tenant_id, account_id), foreign key (tenant_id, account_id) references cloud.accounts on delete cascade
);
alter table cloud.cost_bills enable row level security;
alter table cloud.cost_bills force row level security;
create policy tenant_isolation on cloud.cost_bills using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
