-- Transporter Type Details / Transport Invoice numbering: a deleted row that was
-- linked to another board keeps its number, so the next new row does not reuse it.
-- used_number is the highest such number per board (0 = none); the app numbers a
-- new row one more than the highest of the rows still there and this value.

alter table public.board_snapshots
    add column if not exists used_number integer not null default 0;
