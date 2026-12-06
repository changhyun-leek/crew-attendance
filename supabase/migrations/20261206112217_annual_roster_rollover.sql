-- The browser never accesses the registry tables and functions directly.
create table public.student_registry (
  student_id uuid primary key references public.students(id) on delete restrict,
  is_newcomer boolean not null default true,
  grade text not null default '' check (length(grade) <= 20),
  school text not null default '' check (length(school) <= 60),
  birth_date date,
  phone text not null default '' check (phone = '' or phone ~ '^[0-9 +()-]{7,20}$'),
  guardian text not null default '' check (length(guardian) <= 20),
  guardian_phone text not null default '' check (guardian_phone = '' or guardian_phone ~ '^[0-9 +()-]{7,20}$'),
  registered_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.student_registry enable row level security;
revoke all on table public.student_registry from public, anon, authenticated;
grant select, insert, update on table public.student_registry to service_role;

create function public.register_student(target_actor uuid, target_crew uuid, student_key uuid, student_name text, details jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  existing uuid;
  next_sort integer;
  today date := (now() at time zone 'Asia/Seoul')::date;
begin
  perform 1 from public.profiles p where p.id = target_actor and p.active and
    (p.role = 'executive' or exists (select from public.crew_assignments a where a.profile_id = p.id and a.crew_id = target_crew and a.ends_on is null)) for share;
  if not found then raise exception '학생 등록 권한이 없습니다.'; end if;
  perform 1 from public.crews where id = target_crew and active for update;
  if not found then raise exception '현재 운영 중인 크루를 선택해주세요.'; end if;
  select m.id into existing from public.crew_memberships m join public.student_registry r on r.student_id = m.student_id
    where m.student_id = student_key and m.crew_id = target_crew and r.registered_by = target_actor;
  if found then return existing; end if;

  select coalesce(max(sort_order), -1) + 1 into next_sort from public.crew_memberships where crew_id = target_crew;
  insert into public.students(id, display_name) values (student_key, student_name);
  insert into public.student_registry(student_id,is_newcomer,grade,school,birth_date,phone,guardian,guardian_phone,registered_by)
  values (student_key,coalesce((details->>'newcomer')::boolean,false),coalesce(details->>'grade',''),coalesce(details->>'school',''),
    nullif(details->>'birthDate','')::date,coalesce(details->>'phone',''),coalesce(details->>'guardian',''),coalesce(details->>'guardianPhone',''),target_actor);
  insert into public.crew_memberships(student_id,crew_id,sort_order,joined_on,status_changed_on)
  values (student_key,target_crew,next_sort,today,today) returning id into existing;
  return existing;
end;
$$;
revoke execute on function public.register_student(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.register_student(uuid,uuid,uuid,text,jsonb) to service_role;

create function public.annual_roster_state()
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'staff', profiles.value, 'crews', crews.value, 'assignments', assignments.value,
    'students', students.value,
    'revision', md5(jsonb_build_array(profiles.value,crews.value,assignments.value,students.value)::text)
  )
  from
    (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'role',p.role,'active',p.active,
                'hasAuth',p.auth_user_id is not null,'hasCredential',c.profile_id is not null,'pinReady',coalesce(c.pin_initialized,false)) order by p.id),'[]') value
     from public.profiles p left join public.teacher_credentials c on c.profile_id = p.id) profiles,
    (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'year',operating_year,'active',active) order by id),'[]') value
     from public.crews) crews,
    (select coalesce(jsonb_agg(jsonb_build_object('crewId',a.crew_id,'profileId',a.profile_id) order by a.id),'[]') value
     from public.crew_assignments a join public.crews c on c.id=a.crew_id where a.ends_on is null and c.active) assignments,
    (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'crewId',m.crew_id,'name',s.display_name,'status',m.status) order by m.id),'[]') value
     from public.crew_memberships m join public.crews c on c.id=m.crew_id join public.students s on s.id=m.student_id
     where c.active and m.status <> 'left') students;
$$;
revoke execute on function public.annual_roster_state() from public,anon,authenticated;
grant execute on function public.annual_roster_state() to service_role;

create function public.apply_annual_roster(actor_id uuid, target_year integer, expected_revision text, import_key text, staff jsonb, crews jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Seoul')::date;
  known_result jsonb;
  teacher record;
  crew record;
  student record;
  new_crew_id uuid;
  new_student_id uuid;
  count_students integer := 0;
  count_archived integer;
begin
  lock table public.profiles, public.teacher_credentials, public.crews, public.crew_assignments,
    public.students, public.crew_memberships, public.roster_imports in share row exclusive mode;
  if not exists(select 1 from public.profiles where id=actor_id and active and role='executive')
    then raise exception '현재 임원 계정으로 로그인해주세요.'; end if;
  select result_counts into known_result from public.roster_imports where source_key = import_key;
  if found then return known_result || '{"alreadyApplied":true}'::jsonb; end if;
  if (public.annual_roster_state()->>'revision') is distinct from expected_revision
    then raise exception '명단이 바뀌었습니다. 미리보기를 다시 만들어주세요.'; end if;
  if target_year not between extract(year from today)::int and (extract(year from today)::int + 1)
    or exists(select 1 from public.crews where operating_year >= target_year)
    then raise exception '현재 운영 연도보다 뒤인 새 연도를 선택해주세요.'; end if;
  if not exists (
    select from jsonb_to_recordset(staff) t(id uuid, role text)
    join public.profiles p on p.id=t.id join public.teacher_credentials tc on tc.profile_id=p.id
    where t.role='executive' and p.active and p.role='executive' and p.auth_user_id is not null and tc.pin_initialized
  ) then raise exception '기존에 로그인 가능한 임원을 한 명 이상 포함해주세요.'; end if;
  if jsonb_array_length(crews) = 0 or jsonb_array_length(staff) = 0
    then raise exception '교사와 학생 명단이 모두 필요합니다.'; end if;

  update public.assistant_sessions set active=false where active and crew_id in (select id from public.crews where active);
  update public.crew_assignments set ends_on=greatest(today, starts_on) where ends_on is null;
  update public.crews set active=false, ended_at=today where active;
  get diagnostics count_archived = row_count;
  update public.profiles set active=false,updated_at=now()
    where active and id not in (select t.id from jsonb_to_recordset(staff) t(id uuid));
  for teacher in select * from jsonb_to_recordset(staff) t(id uuid, name text, role text, auth_id uuid, email text, phone_hash text) loop
    if teacher.auth_id is not null then
      insert into public.profiles(id,auth_user_id,display_name,role,active)
        values(teacher.id,teacher.auth_id,teacher.name,teacher.role::public.app_role,true);
      insert into public.teacher_credentials(profile_id,auth_email,pin_initialized,activation_phone_hash)
        values(teacher.id,teacher.email,false,teacher.phone_hash);
    else
      update public.profiles set role=teacher.role::public.app_role,active=true,updated_at=now() where id=teacher.id;
      if not found then raise exception '교사 계정을 찾을 수 없습니다.'; end if;
      if teacher.phone_hash is not null then
        update public.teacher_credentials set activation_phone_hash=teacher.phone_hash,
          activation_failed_count=0,activation_locked_until=null,updated_at=now()
        where profile_id=teacher.id and not pin_initialized;
      end if;
    end if;
  end loop;
  for crew in select * from jsonb_to_recordset(crews) c(name text, teacher_id uuid, students jsonb) loop
    insert into public.crews(name,operating_year) values(crew.name,target_year) returning id into new_crew_id;
    if crew.teacher_id is not null then
      insert into public.crew_assignments(crew_id,profile_id,starts_on) values(new_crew_id,crew.teacher_id,today);
    end if;
    for student in select value, ordinality from jsonb_array_elements_text(crew.students) with ordinality loop
      insert into public.students(display_name) values(student.value) returning id into new_student_id;
      insert into public.crew_memberships(student_id,crew_id,sort_order,joined_on,status_changed_on)
        values(new_student_id,new_crew_id,student.ordinality - 1,today,today);
      count_students := count_students + 1;
    end loop;
  end loop;
  known_result := jsonb_build_object('year',target_year,'staff',jsonb_array_length(staff),'crews',jsonb_array_length(crews),
    'students',count_students,'archivedCrews',count_archived,'alreadyApplied',false);
  insert into public.roster_imports(source_key,imported_by,result_counts) values(import_key,actor_id,known_result);
  return known_result;
end;
$$;
revoke execute on function public.apply_annual_roster(uuid,integer,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.apply_annual_roster(uuid,integer,text,text,jsonb,jsonb) to service_role;
