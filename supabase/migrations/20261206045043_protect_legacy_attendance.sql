-- V1 is retained for administrative backup. Only the trusted backend may access it.
revoke all on table public.crew_members, public.attendance from public, anon, authenticated;
