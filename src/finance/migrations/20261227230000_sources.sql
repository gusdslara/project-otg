-- Qual dos dois valores de uma máquina conta no total, o informado ou o medido pelo provedor, a partir de cada mês. Sem linha, o informado.
create table finance.sources (
  tenant_id uuid not null, machine text not null, from_month date not null check (extract(day from from_month) = 1), source text not null check (source in ('informed', 'measured')),
  primary key (tenant_id, machine, from_month)
);
alter table finance.sources enable row level security;
alter table finance.sources force row level security;
create policy tenant_isolation on finance.sources using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
