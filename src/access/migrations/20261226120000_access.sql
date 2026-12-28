create table access.users (
  tenant_id uuid not null, id uuid not null default gen_random_uuid(),
  name text not null check (length(name) between 1 and 100), email text check (length(email) <= 254),
  role text not null check (role in ('admin', 'dev', 'qa', 'support', 'sales')),
  language text not null default 'pt-BR' check (language in ('pt-BR', 'es', 'en', 'fr')),
  state text not null check (state in ('active', 'invited', 'disabled')),
  password jsonb, -- {salt, hash, n, r, p}; nulo até aceitar o convite
  totp text,      -- cifrado com a chave de OTG_STATE_DIR/secret.key
  totp_counter bigint, -- o último aceito: o mesmo código não vale duas vezes
  legacy boolean not null default false, -- o dono vindo da 0.3.1: entra só com a senha
  created_at timestamptz not null default now(), seen_at timestamptz,
  primary key (tenant_id, id)
);
create unique index users_email on access.users (tenant_id, lower(email));
create unique index users_legacy on access.users (tenant_id) where legacy;

create table access.recovery_codes (
  tenant_id uuid not null, user_id uuid not null, hash text not null, used_at timestamptz,
  primary key (tenant_id, user_id, hash), foreign key (tenant_id, user_id) references access.users on delete cascade
);
create table access.invites (
  tenant_id uuid not null, hash text not null, user_id uuid not null, expires_at timestamptz not null,
  primary key (tenant_id, hash), foreign key (tenant_id, user_id) references access.users on delete cascade
);
create table access.groups (
  tenant_id uuid not null, id uuid not null default gen_random_uuid(), name text not null check (length(name) between 1 and 100),
  primary key (tenant_id, id), unique (tenant_id, name)
);
create table access.group_members (
  tenant_id uuid not null, group_id uuid not null, user_id uuid not null,
  primary key (tenant_id, group_id, user_id),
  foreign key (tenant_id, group_id) references access.groups on delete cascade,
  foreign key (tenant_id, user_id) references access.users on delete cascade
);
create table access.grants (
  tenant_id uuid not null, id uuid not null default gen_random_uuid(), user_id uuid, group_id uuid,
  machine text not null, projects jsonb not null, -- "*" ou [{"id","path"}]
  folders text[] not null default '{}', extras text[] not null default '{}',
  primary key (tenant_id, id), check (num_nonnulls(user_id, group_id) = 1),
  foreign key (tenant_id, user_id) references access.users on delete cascade,
  foreign key (tenant_id, group_id) references access.groups on delete cascade
);
create unique index grants_user on access.grants (tenant_id, user_id, machine) where user_id is not null;
create unique index grants_group on access.grants (tenant_id, group_id, machine) where group_id is not null;

create table access.card_authors (
  tenant_id uuid not null, card uuid not null, user_id uuid not null, primary key (tenant_id, card)
);
create table access.audit (
  tenant_id uuid not null, id bigint generated always as identity, at timestamptz not null default now(),
  user_id uuid, user_name text, ip text, machine text, action text not null, target text, params jsonb,
  result text not null check (result in ('ok', 'denied', 'failed', 'started')), detail text,
  primary key (tenant_id, id)
);
create index audit_recent on access.audit (tenant_id, at desc);
create function access.keep_audit() returns trigger language plpgsql as $$ begin raise exception 'A auditoria não muda.'; end $$;
create trigger audit_append_only before update or delete on access.audit for each row execute function access.keep_audit();

do $$ declare name text; begin
  for name in select tablename from pg_tables where schemaname = 'access' and tablename <> 'schema_migrations' loop
    execute format('alter table access.%I enable row level security', name);
    execute format('alter table access.%I force row level security', name);
    execute format('create policy tenant_isolation on access.%I using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', name);
  end loop;
end $$;
