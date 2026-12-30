-- O link público dos arquivos gerados por uma conversa. Uma linha por conversa: desligar o link apaga a linha.
-- token_hash é por onde o link é achado; token fica cifrado com secret.key, preso a esta linha, para a tela mostrar o link de novo.
create table share.links (
  tenant_id uuid not null, id uuid not null, machine text not null, session text not null,
  token_hash text not null, token text not null,
  user_id text, user_name text not null, at timestamptz not null default now(),
  primary key (tenant_id, id), unique (tenant_id, machine, session), unique (token_hash)
);

alter table share.links enable row level security;
alter table share.links force row level security;
create policy tenant_isolation on share.links using (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) with check (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
