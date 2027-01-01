-- Fila de cards. after_id: o card que vem antes deste; quem não o conhece só perde a ordem. queued: posto em A fazer por alguém, e por isso começa sozinho
-- quando chega a vez. Os cards que já estavam em A fazer ficam com false e continuam esperando ser liberados. Não edite depois de aplicada.
alter table kanban.cards add column queued boolean not null default false;
alter table kanban.cards add column after_id uuid check (after_id <> id);
alter table kanban.cards add constraint cards_after foreign key (tenant_id, after_id) references kanban.cards(tenant_id, id) on delete set null (after_id);
create index cards_after on kanban.cards (tenant_id, after_id) where after_id is not null;
