-- 임원이 명단 파일로 교사·크루·학생을 언제든 교체하고, 바로 되돌릴 수 있게 한다.
create table public.roster_changes (
  id uuid primary key default gen_random_uuid(),
  applied_by uuid references public.profiles(id) on delete set null,
  applied_at timestamptz not null default now(),
  summary jsonb not null,
  before_state jsonb not null,
  after_revision text not null,
  undone_at timestamptz
);
alter table public.roster_changes enable row level security;
revoke all on table public.roster_changes from public, anon, authenticated;
grant select, insert, update on table public.roster_changes to service_role;

create function public.roster_state()
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('staff', p.v, 'crews', c.v, 'assignments', a.v, 'students', s.v,
    'revision', md5(jsonb_build_array(p.v, c.v, a.v, s.v)::text))
  from
    (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',display_name,'role',role,'active',active) order by id),'[]') v from public.profiles) p,
    (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'year',operating_year,'active',active) order by id),'[]') v from public.crews) c,
    (select coalesce(jsonb_agg(jsonb_build_object('crewId',x.crew_id,'profileId',x.profile_id,'primary',x.is_primary) order by x.crew_id,x.profile_id),'[]') v
     from public.crew_assignments x join public.crews k on k.id=x.crew_id where x.ends_on is null and k.active) a,
    (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'studentId',m.student_id,'crewId',m.crew_id,'name',t.display_name,'status',m.status) order by m.crew_id,m.sort_order,m.id),'[]') v
     from public.crew_memberships m join public.crews k on k.id=m.crew_id join public.students t on t.id=m.student_id where k.active and m.status <> 'left') s;
$$;

-- 열려 있는 담당 배정을 원하는 목록과 똑같이 맞춘다.
create function public.set_crew_assignments(wanted jsonb)
returns void language plpgsql set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Seoul')::date;
begin
  update public.crew_assignments a set ends_on = greatest(today, a.starts_on)
    where a.ends_on is null and not exists (select from jsonb_to_recordset(wanted) w("crewId" uuid, "profileId" uuid, "primary" boolean)
      where w."crewId"=a.crew_id and w."profileId"=a.profile_id and w."primary"=a.is_primary);
  insert into public.crew_assignments(crew_id, profile_id, is_primary, starts_on)
    select w."crewId", w."profileId", w."primary", today from jsonb_to_recordset(wanted) w("crewId" uuid, "profileId" uuid, "primary" boolean)
    where not exists (select from public.crew_assignments a where a.ends_on is null and a.crew_id=w."crewId" and a.profile_id=w."profileId" and a.is_primary=w."primary");
end;
$$;

create function public.apply_roster_plan(actor_id uuid, expected_revision text, plan jsonb, summary jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  before_value jsonb;
  item record;
  new_student uuid;
  change_id uuid;
begin
  lock table public.profiles, public.crews, public.crew_assignments, public.students, public.crew_memberships, public.roster_changes in share row exclusive mode;
  if not exists (select from public.profiles where id=actor_id and active and role='executive') then raise exception '임원 권한이 필요합니다.'; end if;
  before_value := public.roster_state();
  if before_value->>'revision' is distinct from expected_revision then raise exception '그사이 명단이 바뀌었습니다. 미리보기를 다시 만들어주세요.'; end if;

  insert into public.profiles(id, display_name, role, active)
    select id, name, role::public.app_role, active from jsonb_to_recordset(plan->'staff') t(id uuid, name text, role text, active boolean)
    on conflict (id) do update set role=excluded.role, active=excluded.active, updated_at=now();
  if not exists (select from public.profiles where active and role='executive') then raise exception '임원이 한 명 이상 있어야 합니다.'; end if;

  insert into public.crews(id, name, operating_year, active)
    select id, name, year, true from jsonb_to_recordset(plan->'crews') t(id uuid, name text, year integer)
    on conflict (id) do update set active=true, ended_at=null;
  update public.assistant_sessions set active=false where active and crew_id in (select value::uuid from jsonb_array_elements_text(plan->'endCrews'));
  update public.crews set active=false, ended_at=today where id in (select value::uuid from jsonb_array_elements_text(plan->'endCrews'));
  perform public.set_crew_assignments(plan->'assignments');

  insert into public.crew_memberships(student_id, crew_id, status, sort_order, joined_on, status_changed_on)
    select m.student_id, t."crewId", m.status, t.sort, today, today
    from jsonb_to_recordset(plan->'moves') t(id uuid, "crewId" uuid, sort integer) join public.crew_memberships m on m.id=t.id;
  update public.crew_memberships set status='left', status_changed_on=today, ended_on=today, updated_at=now()
    where id in (select t.id from jsonb_to_recordset(plan->'moves') t(id uuid) union all select value::uuid from jsonb_array_elements_text(plan->'leaves'));
  for item in select * from jsonb_to_recordset(plan->'adds') t(name text, "crewId" uuid, sort integer) loop
    insert into public.students(display_name) values (item.name) returning id into new_student;
    insert into public.crew_memberships(student_id, crew_id, sort_order, joined_on, status_changed_on) values (new_student, item."crewId", item.sort, today, today);
  end loop;

  insert into public.roster_changes(applied_by, summary, before_state, after_revision)
    values (actor_id, summary, before_value, public.roster_state()->>'revision') returning id into change_id;
  return change_id;
end;
$$;

create function public.undo_roster_change(actor_id uuid, change_id uuid)
returns void language plpgsql set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  change public.roster_changes;
  old jsonb;
  current_value jsonb;
begin
  lock table public.profiles, public.crews, public.crew_assignments, public.students, public.crew_memberships, public.roster_changes in share row exclusive mode;
  if not exists (select from public.profiles where id=actor_id and active and role='executive') then raise exception '임원 권한이 필요합니다.'; end if;
  select * into change from public.roster_changes where undone_at is null order by applied_at desc limit 1;
  if change.id is distinct from change_id then raise exception '가장 최근에 바꾼 명단만 되돌릴 수 있습니다.'; end if;
  current_value := public.roster_state();
  if current_value->>'revision' <> change.after_revision then raise exception '교체한 뒤에 명단을 더 고쳐서 한 번에 되돌릴 수 없습니다. 이전 명단 파일을 다시 올려주세요.'; end if;
  old := change.before_state;

  update public.profiles p set role=t.role::public.app_role, active=t.active, updated_at=now()
    from jsonb_to_recordset(old->'staff') t(id uuid, role text, active boolean) where p.id=t.id and (p.role::text<>t.role or p.active<>t.active);
  update public.profiles set active=false, updated_at=now() where active and id not in (select t.id from jsonb_to_recordset(old->'staff') t(id uuid));

  update public.crew_memberships set status='left', status_changed_on=today, ended_on=today, updated_at=now()
    where id in (select t.id from jsonb_to_recordset(current_value->'students') t(id uuid))
      and id not in (select t.id from jsonb_to_recordset(old->'students') t(id uuid));
  update public.crew_memberships m set status=t.status::public.membership_status, status_changed_on=today, ended_on=null, updated_at=now()
    from jsonb_to_recordset(old->'students') t(id uuid, status text) where m.id=t.id and m.status::text<>t.status;

  update public.crews c set active=true, ended_at=null from jsonb_to_recordset(old->'crews') t(id uuid, active boolean) where c.id=t.id and t.active and not c.active;
  update public.crews set active=false, ended_at=today where active and id not in (select t.id from jsonb_to_recordset(old->'crews') t(id uuid, active boolean) where t.active);
  perform public.set_crew_assignments(old->'assignments');
  update public.roster_changes set undone_at=now() where id=change_id;
end;
$$;

revoke execute on function public.roster_state(), public.set_crew_assignments(jsonb), public.apply_roster_plan(uuid,text,jsonb,jsonb), public.undo_roster_change(uuid,uuid) from public, anon, authenticated;
grant execute on function public.roster_state(), public.set_crew_assignments(jsonb), public.apply_roster_plan(uuid,text,jsonb,jsonb), public.undo_roster_change(uuid,uuid) to service_role;
