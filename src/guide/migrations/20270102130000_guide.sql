-- O guia do primeiro uso e o progresso do tutorial, uma linha por pessoa. Quem não tem linha ainda não começou.
create table guide.progress (
  tenant_id uuid not null, user_id text not null,
  first_use text not null default 'pending' check (first_use in ('pending', 'done')),
  step text, skipped text[] not null default '{}',
  seen text[] not null default '{}', last text, offered boolean not null default false, finished_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

alter table guide.progress enable row level security;
alter table guide.progress force row level security;
create policy tenant_isolation on guide.progress using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Quem já usa o OTG não é mandado para o começo: o guia só se oferece a contas novas. A de uma instalação nova ainda não foi ativada aqui.
do $$
begin
  if to_regclass('access.users') is null then return; end if;
  perform set_config('app.tenant_id', '00000000-0000-4000-8000-000000000001', true);
  insert into guide.progress (tenant_id, user_id, first_use) select tenant_id, id::text, 'done' from access.users where tenant_id = '00000000-0000-4000-8000-000000000001' and state = 'active';
end $$;
