-- O que mudava a história inteira passa a valer por período: a moeda e o fim da energia, e o dia de vencimento de um custo.
alter table finance.energy_rates add column currency text check (currency ~ '^[A-Z]{3}$'), add column ends_on date;
-- Quem aplica pode ser só o dono das tabelas, e o isolamento forçado esconderia dele as linhas a mudar.
alter table finance.energy no force row level security;
alter table finance.energy_rates no force row level security;
update finance.energy_rates r set currency = e.currency, ends_on = e.ends_on from finance.energy e where e.tenant_id = r.tenant_id and e.machine = r.machine;
alter table finance.energy force row level security;
alter table finance.energy_rates force row level security;
alter table finance.energy_rates alter column currency set not null;
-- Uma tarifa que começava depois do fim nunca contou e continua sem contar; daqui em diante, o fim não vem antes do começo.
alter table finance.energy_rates add check (ends_on >= valid_from) not valid;
alter table finance.energy drop column currency, drop column ends_on;

-- O dia que valia até aquele mês (guardado pelo primeiro dia dele), antes de o vencimento mudar.
create table finance.item_dues (
  tenant_id uuid not null, item_id uuid not null, until_month date not null check (extract(day from until_month) = 1), due_day smallint check (due_day between 1 and 31),
  primary key (tenant_id, item_id, until_month), foreign key (tenant_id, item_id) references finance.items on delete cascade
);
alter table finance.item_dues enable row level security;
alter table finance.item_dues force row level security;
create policy tenant_isolation on finance.item_dues using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
