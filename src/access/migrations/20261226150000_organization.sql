-- Quem usa esta instalação. Uma por instalação; outras partes leem daqui o nome.
create table access.organization (
  tenant_id uuid primary key, name text not null check (length(name) between 1 and 100), updated_at timestamptz not null default now()
);
alter table access.organization enable row level security;
alter table access.organization force row level security;
create policy tenant_isolation on access.organization using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
