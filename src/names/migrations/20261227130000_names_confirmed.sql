-- O nome do projeto quando uma pessoa confirmou o domínio ou ligou o automático. Quem diz o nome é a máquina: se ele muda, é preciso aprovar de novo.
alter table names.projects add column label text;
-- Uma gravação que falhou não é uma recusa de ninguém: guarda o motivo e quando dá para tentar de novo.
alter table names.requests drop constraint requests_state_check;
alter table names.requests add constraint requests_state_check check (state in ('waiting', 'done', 'denied', 'failed'));
alter table names.requests add column why text, add column retry_at timestamptz;
