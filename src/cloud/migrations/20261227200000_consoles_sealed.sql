-- O corpo do console passa a ser guardado cifrado. As cópias em texto puro saem: são só uma ajuda, e duravam 7 dias.
-- truncate, e não delete: a política por inquilino esconderia as linhas de quem migra.
truncate table cloud.consoles;
