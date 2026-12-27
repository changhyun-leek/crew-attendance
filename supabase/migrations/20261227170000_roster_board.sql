-- 명단 편집판: 크루 이름 변경, 빠진 학생 다시 넣기, 여러 번 이어서 되돌리기를 지원한다.
create function public.roster_left_students()
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'studentId',x.student_id,'name',x.display_name,'crew',x.name) order by x.ended_on desc, x.display_name),'[]')
  from (
    select distinct on (m.student_id) m.id, m.student_id, t.display_name, c.name, m.ended_on
    from public.crew_memberships m join public.students t on t.id=m.student_id join public.crews c on c.id=m.crew_id
    where m.status='left' and m.ended_on > current_date - 400
      and not exists (select from public.crew_memberships n join public.crews k on k.id=n.crew_id where n.student_id=m.student_id and n.status<>'left' and k.active)
    order by m.student_id, m.ended_on desc, m.updated_at desc
  ) x;
$$;
revoke execute on function public.roster_left_students() from public, anon, authenticated;
grant execute on function public.roster_left_students() to service_role;

create or replace function public.apply_roster_plan(actor_id uuid, expected_revision text, plan jsonb, summary jsonb)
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
    on conflict (id) do update set active=true, ended_at=null, name=excluded.name;
  update public.assistant_sessions set active=false where active and crew_id in (select value::uuid from jsonb_array_elements_text(plan->'endCrews'));
  update public.crews set active=false, ended_at=today where id in (select value::uuid from jsonb_array_elements_text(plan->'endCrews'));
  perform public.set_crew_assignments(plan->'assignments');

  insert into public.crew_memberships(student_id, crew_id, status, sort_order, joined_on, status_changed_on)
    select m.student_id, t."crewId", case when m.status='left' then 'active' else m.status end, t.sort, today, today
    from jsonb_to_recordset(plan->'moves') t(id uuid, "crewId" uuid, sort integer) join public.crew_memberships m on m.id=t.id;
  update public.crew_memberships set status='left', status_changed_on=today, ended_on=today, updated_at=now()
    where status <> 'left' and id in (select t.id from jsonb_to_recordset(plan->'moves') t(id uuid) union all select value::uuid from jsonb_array_elements_text(plan->'leaves'));
  for item in select * from jsonb_to_recordset(plan->'adds') t(name text, "crewId" uuid, sort integer) loop
    insert into public.students(display_name) values (item.name) returning id into new_student;
    insert into public.crew_memberships(student_id, crew_id, sort_order, joined_on, status_changed_on) values (new_student, item."crewId", item.sort, today, today);
  end loop;

  insert into public.roster_changes(applied_by, summary, before_state, after_revision)
    values (actor_id, summary, before_value, public.roster_state()->>'revision') returning id into change_id;
  return change_id;
end;
$$;

create or replace function public.undo_roster_change(actor_id uuid, change_id uuid)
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
  if current_value->>'revision' <> change.after_revision then raise exception '그 뒤에 명단이 더 바뀌어서 한 번에 되돌릴 수 없습니다. 명단 편집에서 직접 고쳐주세요.'; end if;
  old := change.before_state;

  update public.profiles p set role=t.role::public.app_role, active=t.active, updated_at=now()
    from jsonb_to_recordset(old->'staff') t(id uuid, role text, active boolean) where p.id=t.id and (p.role::text<>t.role or p.active<>t.active);
  update public.profiles set active=false, updated_at=now() where active and id not in (select t.id from jsonb_to_recordset(old->'staff') t(id uuid));

  update public.crew_memberships set status='left', status_changed_on=today, ended_on=today, updated_at=now()
    where id in (select t.id from jsonb_to_recordset(current_value->'students') t(id uuid))
      and id not in (select t.id from jsonb_to_recordset(old->'students') t(id uuid));
  update public.crew_memberships m set status=t.status::public.membership_status, status_changed_on=today, ended_on=null, updated_at=now()
    from jsonb_to_recordset(old->'students') t(id uuid, status text) where m.id=t.id and m.status::text<>t.status;

  update public.crews c set name=t.name from jsonb_to_recordset(old->'crews') t(id uuid, name text) where c.id=t.id and c.name<>t.name;
  update public.crews c set active=true, ended_at=null from jsonb_to_recordset(old->'crews') t(id uuid, active boolean) where c.id=t.id and t.active and not c.active;
  update public.crews set active=false, ended_at=today where active and id not in (select t.id from jsonb_to_recordset(old->'crews') t(id uuid, active boolean) where t.active);
  perform public.set_crew_assignments(old->'assignments');
  update public.roster_changes set undone_at=now() where id=change_id;
  -- 그 앞의 변경도 이어서 되돌릴 수 있게 기준을 지금 상태로 맞춘다.
  update public.roster_changes set after_revision=public.roster_state()->>'revision'
    where after_revision=old->>'revision' and id=(select r.id from public.roster_changes r where r.undone_at is null order by r.applied_at desc limit 1);
end;
$$;
