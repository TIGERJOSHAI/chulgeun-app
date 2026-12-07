-- 출퇴근 앱: 데이터 구조와 서버 함수
--
-- 원칙
--  1. 테이블은 직접 읽고 쓸 수 없습니다(RLS 켜고 정책 없음). 아래 함수로만 접근합니다.
--  2. 모든 함수는 로그인한 사람(auth.uid())을 확인하고, 관리자 전용 함수는 역할을 다시 확인합니다.
--  3. 출근·퇴근 시각은 휴대폰 시계가 아니라 서버 시각으로 기록합니다.
--  4. 동료에게는 "근무 중인지 여부"만 내려갑니다. 시각과 위치는 본인과 관리자만 받습니다.
--  5. 위치 수집에 동의한 사람만 앱을 씁니다. 동의하지 않으면 앱이 닫히고, 기록 함수도 거부합니다.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- tables

create table public.settings (
  id int primary key default 1 check (id = 1),
  company_name text not null default '',
  invite_code text not null,
  retention text not null default '',
  consent_version int not null default 1,
  office_lat double precision,
  office_lng double precision,
  office_radius int not null default 200 check (office_radius between 30 and 5000),
  updated_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  name text not null,
  role text not null default 'staff' check (role in ('staff','manager')),
  active boolean not null default true,
  consent_version int,
  consent_at timestamptz,
  seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.attendance (
  user_id uuid not null references public.profiles(id),
  day date not null,
  in_at timestamptz,
  in_lat double precision,
  in_lng double precision,
  in_acc real,
  in_dist int,
  in_place text,
  in_src text,
  in_loc text,
  out_at timestamptz,
  out_lat double precision,
  out_lng double precision,
  out_acc real,
  out_dist int,
  out_place text,
  out_src text,
  out_loc text,
  memo text,
  primary key (user_id, day)
);
create index attendance_day_idx on public.attendance(day);

create table public.leaves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  kind text not null check (kind in ('full','am','pm')),
  from_day date not null,
  to_day date not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled','withdrawn')),
  req jsonb,
  reject_reason text,
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (to_day >= from_day)
);
create index leaves_user_idx on public.leaves(user_id);

create table public.fixes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  day date not null,
  which text not null check (which in ('in','out')),
  at_time time not null,
  place text not null default '',
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reject_reason text,
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index fixes_user_idx on public.fixes(user_id);

create table public.history (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid not null references public.profiles(id),
  subject uuid not null references public.profiles(id),
  ref_kind text not null check (ref_kind in ('leave','fix','day','profile','settings')),
  ref_id text not null,
  action text not null,
  note text not null default '',
  by_mgr boolean not null default false
);
create index history_subject_idx on public.history(subject);

create table public.join_tries (
  user_id uuid primary key,
  n int not null default 0,
  since timestamptz not null default now()
);

insert into public.settings(id, invite_code)
values (1, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)))
on conflict (id) do nothing;

-- Days nobody is expected at work: public holidays, and the company's own days off.
-- Public holidays are filled in for the years the government has announced (the yearly
-- 월력요항, published each June for the year after); a manager adds the company's days
-- and may take any day out again. Weekends are not listed: they are off without saying.
-- A day taken out stays in the table, marked: putting it back keeps what kind of day it was.
create table public.days_off (
  day date primary key,
  name text not null check (btrim(name) <> ''),
  kind text not null default 'company' check (kind in ('public','company')),
  removed_at timestamptz,
  created_at timestamptz not null default now()
);

-- 2027: 우주항공청 「2027년 월력요항」 (2026-06-29). 노동절·제헌절 are public holidays from 2026.
insert into public.days_off(day, name, kind) values
  ('2026-12-25', '성탄절', 'public'),
  ('2027-01-01', '신정', 'public'),
  ('2027-02-06', '설 연휴', 'public'),
  ('2027-02-07', '설날', 'public'),
  ('2027-02-08', '설 연휴', 'public'),
  ('2027-02-09', '대체공휴일(설날)', 'public'),
  ('2027-03-01', '삼일절', 'public'),
  ('2027-05-01', '노동절', 'public'),
  ('2027-05-03', '대체공휴일(노동절)', 'public'),
  ('2027-05-05', '어린이날', 'public'),
  ('2027-05-13', '부처님오신날', 'public'),
  ('2027-06-06', '현충일', 'public'),
  ('2027-07-17', '제헌절', 'public'),
  ('2027-07-19', '대체공휴일(제헌절)', 'public'),
  ('2027-08-15', '광복절', 'public'),
  ('2027-08-16', '대체공휴일(광복절)', 'public'),
  ('2027-09-14', '추석 연휴', 'public'),
  ('2027-09-15', '추석', 'public'),
  ('2027-09-16', '추석 연휴', 'public'),
  ('2027-10-03', '개천절', 'public'),
  ('2027-10-04', '대체공휴일(개천절)', 'public'),
  ('2027-10-09', '한글날', 'public'),
  ('2027-10-11', '대체공휴일(한글날)', 'public'),
  ('2027-12-25', '성탄절', 'public'),
  ('2027-12-27', '대체공휴일(성탄절)', 'public')
on conflict (day) do nothing;

alter table public.settings   enable row level security;
alter table public.profiles   enable row level security;
alter table public.attendance enable row level security;
alter table public.leaves     enable row level security;
alter table public.fixes      enable row level security;
alter table public.history    enable row level security;
alter table public.join_tries enable row level security;
alter table public.days_off   enable row level security;

revoke all on table public.settings, public.profiles, public.attendance, public.leaves,
  public.fixes, public.history, public.join_tries, public.days_off from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- ---------------------------------------------------------------- helpers

create or replace function public.kst_today() returns date
language sql stable set search_path = public, pg_temp as $$
  select (now() at time zone 'Asia/Seoul')::date
$$;

create or replace function public.dist_m(lat1 double precision, lng1 double precision,
                                         lat2 double precision, lng2 double precision) returns int
language sql immutable set search_path = public, pg_temp as $$
  select case when lat1 is null or lng1 is null or lat2 is null or lng2 is null then null
  else round(6371000 * 2 * asin(least(1, sqrt(
         power(sin(radians(lat2 - lat1) / 2), 2)
         + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))))::int
  end
$$;

-- Who is calling. Raises a short code the app turns into a message.
create or replace function public._me(need_mgr boolean default false) returns public.profiles
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare p public.profiles;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into p from public.profiles where id = auth.uid();
  if not found then raise exception 'no_profile'; end if;
  if not p.active then raise exception 'inactive'; end if;
  if need_mgr and p.role <> 'manager' then raise exception 'not_manager'; end if;
  return p;
end $$;

create or replace function public._log(p_actor uuid, p_subject uuid, p_kind text, p_ref text,
                                       p_action text, p_note text, p_mgr boolean) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into public.history(actor, subject, ref_kind, ref_id, action, note, by_mgr)
  values (p_actor, p_subject, p_kind, p_ref, p_action, coalesce(p_note, ''), p_mgr)
$$;

create or replace function public._kind_label(p_kind text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select case p_kind when 'full' then '연차' when 'am' then '오전 반차' when 'pm' then '오후 반차' else '휴가' end
$$;

create or replace function public._leave_label(p_kind text, p_from date, p_to date) returns text
language sql immutable set search_path = public, pg_temp as $$
  select to_char(p_from, 'FMMM.DD')
    || case when p_to is not null and p_to <> p_from then ' ~ ' || to_char(p_to, 'FMMM.DD') else '' end
    || ' ' || public._kind_label(p_kind)
$$;

-- Half days are single days; a leave may not run longer than 60 days.
create or replace function public._chk_leave(p_kind text, p_from date, inout p_to date)
language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if p_kind is null or p_kind not in ('full','am','pm') or p_from is null then raise exception 'bad_request'; end if;
  if p_kind <> 'full' or p_to is null then p_to := p_from; end if;
  if p_to < p_from then raise exception 'bad_dates'; end if;
  if p_to - p_from > 60 then raise exception 'bad_dates'; end if;
end $$;

-- ---------------------------------------------------------------- joining

-- First person to join with the invite code becomes the manager.
create or replace function public.join_company(p_code text, p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s public.settings; p public.profiles; t public.join_tries;
  nm text := btrim(coalesce(p_name, '')); is_first boolean;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into p from public.profiles where id = auth.uid();
  if found then return jsonb_build_object('role', p.role); end if;

  select * into t from public.join_tries where user_id = auth.uid();
  if found and t.since > now() - interval '1 hour' and t.n >= 10 then raise exception 'too_many'; end if;

  select * into s from public.settings where id = 1;
  if btrim(coalesce(p_code, '')) = '' or upper(btrim(p_code)) <> upper(s.invite_code) then
    insert into public.join_tries(user_id, n, since) values (auth.uid(), 1, now())
    on conflict (user_id) do update
      set n = case when public.join_tries.since > now() - interval '1 hour' then public.join_tries.n + 1 else 1 end,
          since = case when public.join_tries.since > now() - interval '1 hour' then public.join_tries.since else now() end;
    return jsonb_build_object('error', 'bad_code');
  end if;
  if length(nm) < 1 or length(nm) > 30 then raise exception 'bad_name'; end if;

  perform pg_advisory_xact_lock(471100);
  is_first := not exists (select 1 from public.profiles);
  insert into public.profiles(id, name, role)
  values (auth.uid(), nm, case when is_first then 'manager' else 'staff' end)
  returning * into p;
  return jsonb_build_object('role', p.role);
end $$;

-- ---------------------------------------------------------------- reading

create or replace function public.get_state(p_from date default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  me public.profiles; s public.settings;
  t date := public.kst_today(); f date; res jsonb; is_mgr boolean;
begin
  me := public._me();
  select * into s from public.settings where id = 1;
  is_mgr := me.role = 'manager';
  f := least(coalesce(p_from, t - 62), t - 62);

  res := jsonb_build_object(
    'today', t,
    'now', now(),
    'me', jsonb_build_object('id', me.id, 'name', me.name, 'role', me.role,
            'consent_version', me.consent_version, 'consent_at', me.consent_at, 'seen_at', me.seen_at),
    'settings', jsonb_build_object('company_name', s.company_name, 'retention', s.retention,
            'consent_version', s.consent_version, 'office_set', s.office_lat is not null,
            'office_radius', s.office_radius)
        || case when is_mgr then jsonb_build_object('invite_code', s.invite_code,
              'office_lat', s.office_lat, 'office_lng', s.office_lng) else '{}'::jsonb end,
    'my', jsonb_build_object(
      'days', coalesce((select jsonb_agg(to_jsonb(a) order by a.day)
                 from public.attendance a where a.user_id = me.id and a.day >= t - 62), '[]'::jsonb),
      'leaves', coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at)
                 from public.leaves l where l.user_id = me.id), '[]'::jsonb),
      'fixes', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at)
                 from public.fixes x where x.user_id = me.id), '[]'::jsonb),
      'history', coalesce((select jsonb_agg(to_jsonb(h) order by h.at, h.id)
                 from public.history h
                 where h.subject = me.id and h.ref_kind in ('leave','fix','day')), '[]'::jsonb)),
    -- Names, so the app can say who handled a request.
    'names', coalesce((select jsonb_object_agg(p.id, p.name) from public.profiles p), '{}'::jsonb),
    -- Colleagues who use the app (they agreed to the current terms, or are at work right now):
    -- name and whether they are working. Nothing else.
    'team', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.name, 'working', q.working) order by q.name)
               from (select p.id, p.name,
                       exists (select 1 from public.attendance a
                                where a.user_id = p.id and a.in_at is not null and a.out_at is null
                                  and (a.day = t or (a.day = t - 1 and a.in_at > now() - interval '20 hours'))) as working,
                       (p.consent_at is not null and p.consent_version is not distinct from s.consent_version) as agreed
                     from public.profiles p where p.active) q
               where q.agreed or q.working), '[]'::jsonb));

  if is_mgr then
    res := res || jsonb_build_object('mgr', jsonb_build_object(
      'from', f,
      'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'role', p.role,
                   'active', p.active, 'consent_at', p.consent_at, 'consent_version', p.consent_version,
                   'created_at', p.created_at, 'email', u.email) order by p.name)
                 from public.profiles p left join auth.users u on u.id = p.id), '[]'::jsonb),
      'days', coalesce((select jsonb_agg(to_jsonb(a)) from public.attendance a where a.day >= f), '[]'::jsonb),
      'leaves', coalesce((select jsonb_agg(to_jsonb(l)) from public.leaves l), '[]'::jsonb),
      'fixes', coalesce((select jsonb_agg(to_jsonb(x)) from public.fixes x), '[]'::jsonb),
      'history', coalesce((select jsonb_agg(to_jsonb(h) order by h.at, h.id)
                 from (select * from public.history order by at desc, id desc limit 400) h), '[]'::jsonb)));
  end if;
  return res;
end $$;

-- ---------------------------------------------------------------- employee actions

create or replace function public.consent(p_agree boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; s public.settings;
begin
  me := public._me();
  select * into s from public.settings where id = 1;
  if btrim(s.company_name) = '' or btrim(s.retention) = '' then raise exception 'consent_not_ready'; end if;
  if p_agree then
    update public.profiles set consent_version = s.consent_version, consent_at = now() where id = me.id;
    perform public._log(me.id, me.id, 'profile', me.id::text, '위치정보 수집 동의', s.consent_version || '판', false);
  else
    -- "No" is recorded so a manager can see who is not using the app. The app closes for that
    -- person and asks again the next time they open it.
    update public.profiles set consent_version = s.consent_version, consent_at = null where id = me.id;
    perform public._log(me.id, me.id, 'profile', me.id::text, '위치정보 수집 미동의', s.consent_version || '판', false);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Clock in or out. Time is the server's. Clocking needs a valid location consent: without
-- one this function refuses, and the person follows the company's other procedure.
-- Coordinates may still be missing when the phone could not get a position; the record
-- then says so. A clock-out shortly after midnight closes yesterday's open record.
create or replace function public.clock(p_which text,
                                        p_lat double precision default null,
                                        p_lng double precision default null,
                                        p_acc real default null,
                                        p_place text default '',
                                        p_memo text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me public.profiles; s public.settings; a public.attendance;
  t date := public.kst_today(); d int; loc text;
  pl text := left(btrim(coalesce(p_place, '')), 40);
  mm text := left(btrim(coalesce(p_memo, '')), 80);
  has_row boolean; has_consent boolean;
begin
  me := public._me();
  select * into s from public.settings where id = 1;
  has_consent := me.consent_at is not null and me.consent_version is not distinct from s.consent_version;
  if p_which is null or p_which not in ('in','out') then raise exception 'bad_request'; end if;
  if (p_lat is null) <> (p_lng is null) then raise exception 'bad_request'; end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180) then
    raise exception 'bad_request';
  end if;
  if not has_consent then raise exception 'need_consent'; end if;
  loc := case when p_lat is not null then 'gps' else 'fail' end;
  d := public.dist_m(p_lat, p_lng, s.office_lat, s.office_lng);

  select * into a from public.attendance where user_id = me.id and day = t for update;
  has_row := found;

  if p_which = 'in' then
    if has_row and a.in_at is not null then raise exception 'already_in'; end if;
    if has_row and a.out_at is not null then raise exception 'already_out'; end if;
    insert into public.attendance(user_id, day, in_at, in_lat, in_lng, in_acc, in_dist, in_place, in_src, in_loc)
    values (me.id, t, now(), p_lat, p_lng, p_acc, d, pl, 'self', loc);
    return jsonb_build_object('day', t);
  end if;

  if has_row and a.out_at is not null then raise exception 'already_out'; end if;
  if not has_row then
    -- worked past midnight: close yesterday's record instead of opening a new day
    update public.attendance
       set out_at = now(), out_lat = p_lat, out_lng = p_lng, out_acc = p_acc, out_dist = d,
           out_place = pl, out_src = 'self', out_loc = loc, memo = mm
     where user_id = me.id and day = t - 1 and in_at is not null and out_at is null
       and in_at > now() - interval '20 hours';
    if found then return jsonb_build_object('day', t - 1); end if;
    insert into public.attendance(user_id, day, out_at, out_lat, out_lng, out_acc, out_dist, out_place, out_src, out_loc, memo)
    values (me.id, t, now(), p_lat, p_lng, p_acc, d, pl, 'self', loc, mm);
  else
    update public.attendance
       set out_at = now(), out_lat = p_lat, out_lng = p_lng, out_acc = p_acc, out_dist = d,
           out_place = pl, out_src = 'self', out_loc = loc, memo = mm
     where user_id = me.id and day = t;
  end if;
  return jsonb_build_object('day', t);
end $$;

create or replace function public.leave_request(p_kind text, p_from date, p_to date default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; v_to date; v_id uuid;
begin
  me := public._me();
  v_to := public._chk_leave(p_kind, p_from, p_to);
  insert into public.leaves(user_id, kind, from_day, to_day) values (me.id, p_kind, p_from, v_to) returning id into v_id;
  perform public._log(me.id, me.id, 'leave', v_id::text, '신청', '', false);
  return jsonb_build_object('id', v_id);
end $$;

-- Editable only until a manager decides.
create or replace function public.leave_edit(p_id uuid, p_kind text, p_from date, p_to date default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; l public.leaves; v_to date;
begin
  me := public._me();
  select * into l from public.leaves where id = p_id and user_id = me.id for update;
  if not found then raise exception 'not_found'; end if;
  if l.status <> 'pending' then raise exception 'locked'; end if;
  v_to := public._chk_leave(p_kind, p_from, p_to);
  update public.leaves set kind = p_kind, from_day = p_from, to_day = v_to where id = p_id;
  perform public._log(me.id, me.id, 'leave', p_id::text, '신청 내용 수정', '', false);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.leave_withdraw(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; l public.leaves;
begin
  me := public._me();
  select * into l from public.leaves where id = p_id and user_id = me.id for update;
  if not found then raise exception 'not_found'; end if;
  if l.status <> 'pending' then raise exception 'locked'; end if;
  update public.leaves set status = 'withdrawn' where id = p_id;
  perform public._log(me.id, me.id, 'leave', p_id::text, '신청 취소', '', false);
  return jsonb_build_object('ok', true);
end $$;

-- After approval the employee can only ask: p_type is 'change' or 'cancel'.
create or replace function public.leave_ask(p_id uuid, p_type text, p_kind text default null,
                                            p_from date default null, p_to date default null,
                                            p_note text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; l public.leaves; v_to date; nt text := left(btrim(coalesce(p_note, '')), 100);
begin
  me := public._me();
  select * into l from public.leaves where id = p_id and user_id = me.id for update;
  if not found then raise exception 'not_found'; end if;
  if l.status <> 'approved' or l.req is not null then raise exception 'locked'; end if;
  if p_type = 'cancel' then
    update public.leaves set req = jsonb_build_object('type', 'cancel', 'note', nt, 'at', now()) where id = p_id;
    perform public._log(me.id, me.id, 'leave', p_id::text, '취소 요청', nt, false);
  elsif p_type = 'change' then
    v_to := public._chk_leave(p_kind, p_from, p_to);
    if p_kind = l.kind and p_from = l.from_day and v_to = l.to_day then raise exception 'no_change'; end if;
    update public.leaves set req = jsonb_build_object('type', 'change', 'kind', p_kind,
        'from', p_from, 'to', v_to, 'note', nt, 'at', now()) where id = p_id;
    perform public._log(me.id, me.id, 'leave', p_id::text, '변경 요청', nt, false);
  else
    raise exception 'bad_request';
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.leave_ask_withdraw(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; l public.leaves;
begin
  me := public._me();
  select * into l from public.leaves where id = p_id and user_id = me.id for update;
  if not found then raise exception 'not_found'; end if;
  if l.status <> 'approved' or l.req is null then raise exception 'locked'; end if;
  update public.leaves set req = null where id = p_id;
  perform public._log(me.id, me.id, 'leave', p_id::text, '요청 거둠', '', false);
  return jsonb_build_object('ok', true);
end $$;

-- Records cannot be edited directly; the employee asks and a manager decides.
create or replace function public.fix_request(p_day date, p_which text, p_time time,
                                              p_place text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; t date := public.kst_today(); v_id uuid;
  rs text := left(btrim(coalesce(p_reason, '')), 200);
begin
  me := public._me();
  if p_day is null or p_which is null or p_which not in ('in','out') or p_time is null then raise exception 'bad_request'; end if;
  if p_day > t or p_day < t - 62 then raise exception 'bad_dates'; end if;
  if rs = '' then raise exception 'need_reason'; end if;
  insert into public.fixes(user_id, day, which, at_time, place, reason)
  values (me.id, p_day, p_which, p_time, left(btrim(coalesce(p_place, '')), 40), rs)
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.mark_seen() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles;
begin
  me := public._me();
  update public.profiles set seen_at = now() where id = me.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.set_name(p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; nm text := btrim(coalesce(p_name, ''));
begin
  me := public._me();
  if length(nm) < 1 or length(nm) > 30 then raise exception 'bad_name'; end if;
  update public.profiles set name = nm where id = me.id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- manager actions

create or replace function public.mgr_leave_decide(p_id uuid, p_approve boolean, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; l public.leaves; rs text := left(btrim(coalesce(p_reason, '')), 200);
begin
  me := public._me(true);
  select * into l from public.leaves where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if l.status <> 'pending' then raise exception 'not_pending'; end if;
  if p_approve then
    update public.leaves set status = 'approved', decided_by = me.id, decided_at = now() where id = p_id;
    perform public._log(me.id, l.user_id, 'leave', p_id::text, '승인', '', true);
  else
    if rs = '' then raise exception 'need_reason'; end if;
    update public.leaves set status = 'rejected', reject_reason = rs, decided_by = me.id, decided_at = now() where id = p_id;
    perform public._log(me.id, l.user_id, 'leave', p_id::text, '반려', rs, true);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- A manager may correct a leave, always with a reason that stays in the history.
create or replace function public.mgr_leave_edit(p_id uuid, p_kind text, p_from date, p_to date, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; l public.leaves; v_to date; rs text := left(btrim(coalesce(p_reason, '')), 200);
begin
  me := public._me(true);
  select * into l from public.leaves where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if l.status not in ('pending','approved') then raise exception 'locked'; end if;
  if rs = '' then raise exception 'need_reason'; end if;
  v_to := public._chk_leave(p_kind, p_from, p_to);
  if p_kind = l.kind and p_from = l.from_day and v_to = l.to_day then raise exception 'no_change'; end if;
  update public.leaves set kind = p_kind, from_day = p_from, to_day = v_to where id = p_id;
  perform public._log(me.id, l.user_id, 'leave', p_id::text, '관리자 수정',
    '바꾸기 전 ' || public._leave_label(l.kind, l.from_day, l.to_day)
    || ', 바꾼 뒤 ' || public._leave_label(p_kind, p_from, v_to) || '. 사유: ' || rs, true);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mgr_ask_decide(p_id uuid, p_approve boolean, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; l public.leaves; rs text := left(btrim(coalesce(p_reason, '')), 200); is_cancel boolean;
begin
  me := public._me(true);
  select * into l from public.leaves where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if l.status <> 'approved' or l.req is null then raise exception 'not_pending'; end if;
  is_cancel := l.req->>'type' = 'cancel';
  if p_approve then
    if is_cancel then
      update public.leaves set status = 'cancelled', req = null where id = p_id;
      perform public._log(me.id, l.user_id, 'leave', p_id::text, '취소 요청 승인', '', true);
    else
      update public.leaves set kind = l.req->>'kind', from_day = (l.req->>'from')::date,
             to_day = (l.req->>'to')::date, req = null where id = p_id;
      perform public._log(me.id, l.user_id, 'leave', p_id::text, '변경 요청 승인',
        public._leave_label(l.req->>'kind', (l.req->>'from')::date, (l.req->>'to')::date), true);
    end if;
  else
    if rs = '' then raise exception 'need_reason'; end if;
    update public.leaves set req = null where id = p_id;
    perform public._log(me.id, l.user_id, 'leave', p_id::text,
      case when is_cancel then '취소 요청 반려' else '변경 요청 반려' end, rs, true);
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mgr_fix_decide(p_id uuid, p_approve boolean, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; x public.fixes; rs text := left(btrim(coalesce(p_reason, '')), 200); ts timestamptz;
begin
  me := public._me(true);
  select * into x from public.fixes where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if x.status <> 'pending' then raise exception 'not_pending'; end if;
  if p_approve then
    ts := (x.day + x.at_time) at time zone 'Asia/Seoul';
    if x.which = 'in' then
      insert into public.attendance(user_id, day, in_at, in_place, in_src) values (x.user_id, x.day, ts, x.place, 'fix')
      on conflict (user_id, day) do update set in_at = excluded.in_at, in_lat = null, in_lng = null,
        in_acc = null, in_dist = null, in_place = excluded.in_place, in_src = 'fix', in_loc = null;
    else
      insert into public.attendance(user_id, day, out_at, out_place, out_src) values (x.user_id, x.day, ts, x.place, 'fix')
      on conflict (user_id, day) do update set out_at = excluded.out_at, out_lat = null, out_lng = null,
        out_acc = null, out_dist = null, out_place = excluded.out_place, out_src = 'fix', out_loc = null;
    end if;
    update public.fixes set status = 'approved', decided_by = me.id, decided_at = now() where id = p_id;
    perform public._log(me.id, x.user_id, 'day', x.day::text,
      case when x.which = 'in' then '출근 정정 승인' else '퇴근 정정 승인' end, x.reason, true);
  else
    if rs = '' then raise exception 'need_reason'; end if;
    update public.fixes set status = 'rejected', reject_reason = rs, decided_by = me.id, decided_at = now() where id = p_id;
    perform public._log(me.id, x.user_id, 'fix', p_id::text, '정정 요청 반려', rs, true);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Changing the retention period changes what people agreed to, so everyone is asked again.
create or replace function public.mgr_settings(p_company text, p_code text, p_retention text, p_radius int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; s public.settings;
  cn text := left(btrim(coalesce(p_company, '')), 60);
  cd text := upper(btrim(coalesce(p_code, '')));
  rt text := left(btrim(coalesce(p_retention, '')), 100);
  bump boolean;
begin
  me := public._me(true);
  select * into s from public.settings where id = 1 for update;
  if cn = '' or rt = '' then raise exception 'need_fields'; end if;
  if length(cd) < 6 or length(cd) > 20 or cd ~ '\s' then raise exception 'bad_code_format'; end if;
  if p_radius is null or p_radius < 30 or p_radius > 5000 then raise exception 'bad_radius'; end if;
  bump := s.retention <> '' and (rt <> s.retention);
  update public.settings set company_name = cn, invite_code = cd, retention = rt, office_radius = p_radius,
         consent_version = s.consent_version + case when bump then 1 else 0 end, updated_at = now() where id = 1;
  perform public._log(me.id, me.id, 'settings', '1', '설정 변경',
    case when bump then '보관 기간 변경: 전원 재동의 필요' else '' end, true);
  return jsonb_build_object('reconsent', bump);
end $$;

create or replace function public.mgr_office(p_lat double precision, p_lng double precision) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles;
begin
  me := public._me(true);
  if (p_lat is null) <> (p_lng is null) then raise exception 'bad_request'; end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180) then raise exception 'bad_request'; end if;
  update public.settings set office_lat = p_lat, office_lng = p_lng, updated_at = now() where id = 1;
  perform public._log(me.id, me.id, 'settings', '1',
    case when p_lat is null then '본사 위치 삭제' else '본사 위치 등록' end, '', true);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mgr_member(p_user uuid, p_role text, p_active boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; p public.profiles;
begin
  me := public._me(true);
  if p_role is null or p_role not in ('staff','manager') or p_active is null then raise exception 'bad_request'; end if;
  select * into p from public.profiles where id = p_user for update;
  if not found then raise exception 'not_found'; end if;
  if (p.role = 'manager' and p.active) and (p_role <> 'manager' or not p_active)
     and not exists (select 1 from public.profiles where role = 'manager' and active and id <> p_user) then
    raise exception 'last_manager';
  end if;
  update public.profiles set role = p_role, active = p_active where id = p_user;
  perform public._log(me.id, p_user, 'profile', p_user::text, '계정 변경',
    case when p_role = 'manager' then '관리자' else '직원' end || ', ' || case when p_active then '사용 중' else '사용 중지' end, true);
  return jsonb_build_object('ok', true);
end $$;

-- A forgotten password: the manager sets a temporary one and tells the person.
create or replace function public.mgr_reset_password(p_user uuid, p_password text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles;
begin
  me := public._me(true);
  if p_password is null or length(p_password) < 8 or length(p_password) > 72 then raise exception 'bad_password'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'not_found'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         updated_at = now() where id = p_user;
  perform public._log(me.id, p_user, 'profile', p_user::text, '비밀번호 초기화', '', true);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- who may call what

-- ---------------------------------------------------------------- leave calendar

-- Who is off on which days, in a window of at most two months. Everyone sees approved leave:
-- whose it is, which days, whole or half day, and nothing else. A manager also sees requests
-- that are still waiting; an employee sees only their own waiting requests.
create or replace function public.leave_calendar(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare me public.profiles; t date;
begin
  me := public._me();
  if p_from is null or p_to is null or p_to < p_from then raise exception 'bad_dates'; end if;
  t := least(p_to, p_from + 62);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', l.id, 'user_id', l.user_id, 'name', p.name, 'kind', l.kind,
                                        'from_day', l.from_day, 'to_day', l.to_day, 'status', l.status)
                     order by l.from_day, p.name, l.id)
    from public.leaves l join public.profiles p on p.id = l.user_id
    where p.active and l.from_day <= t and l.to_day >= p_from
      and (l.status = 'approved' or (l.status = 'pending' and (me.role = 'manager' or l.user_id = me.id)))
  ), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- numbers

-- The bare facts the numbers are worked out from, over any period: who clocked in and out
-- when, and approved leave. A manager gets everyone; anyone else only their own. Never
-- coordinates. With p_detail (for the file a manager downloads) each day also carries what
-- the day's line in the books shows: distance from the office, the place typed, the memo.
create or replace function public.stats_days(p_from date, p_to date, p_detail boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare me public.profiles; mgr boolean;
begin
  me := public._me();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'bad_dates'; end if;
  mgr := me.role = 'manager';
  return jsonb_build_object(
    'from', p_from, 'to', p_to,
    -- first: the day a person's records begin. Working days before it are not days to check.
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'active', p.active,
                 'first', least((select min(a.day) from public.attendance a
                                  where a.user_id = p.id and (a.in_at is not null or a.out_at is not null)),
                                (select min(l.from_day) from public.leaves l
                                  where l.user_id = p.id and l.status = 'approved'))) order by p.name)
               from public.profiles p where mgr or p.id = me.id), '[]'::jsonb),
    'days', coalesce((select jsonb_agg(
                 jsonb_build_object('u', a.user_id, 'd', a.day, 'i', a.in_at, 'o', a.out_at,
                   -- nl: clocked by the person, and the phone could not say where
                   'nl', coalesce((a.in_at is not null and a.in_src <> 'fix' and a.in_lat is null)
                               or (a.out_at is not null and a.out_src <> 'fix' and a.out_lat is null), false))
                 || case when coalesce(p_detail, false) then jsonb_build_object(
                      'is', a.in_src, 'ig', a.in_lat is not null, 'id', a.in_dist, 'ip', a.in_place,
                      'os', a.out_src, 'og', a.out_lat is not null, 'od', a.out_dist, 'op', a.out_place, 'm', a.memo)
                    else '{}'::jsonb end
                 order by a.day)
               from public.attendance a
               where a.day between p_from and p_to and (mgr or a.user_id = me.id)), '[]'::jsonb),
    'leaves', coalesce((select jsonb_agg(jsonb_build_object('u', l.user_id, 'k', l.kind, 'f', l.from_day, 't', l.to_day) order by l.from_day)
               from public.leaves l
               where l.status = 'approved' and l.from_day <= p_to and l.to_day >= p_from
                 and (mgr or l.user_id = me.id)), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- days off

-- Everyone who uses the app gets the list: it decides which days count as working days.
create or replace function public.days_off_list() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare me public.profiles;
begin
  me := public._me();
  return coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'name', d.name, 'kind', d.kind) order by d.day)
                   from public.days_off d where d.removed_at is null), '[]'::jsonb);
end $$;

-- A manager adds a day off. On a day that is already listed this only changes its name;
-- on a day that was taken out, it puts the day back.
create or replace function public.mgr_day_off_add(p_day date, p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; t date := public.kst_today(); nm text := left(btrim(coalesce(p_name, '')), 20);
begin
  me := public._me(true);
  if p_day is null then raise exception 'bad_request'; end if;
  if p_day < t - 400 or p_day > t + 800 then raise exception 'bad_dates'; end if;
  if nm = '' then raise exception 'need_name'; end if;
  insert into public.days_off(day, name, kind) values (p_day, nm, 'company')
  on conflict (day) do update set name = excluded.name, removed_at = null;
  perform public._log(me.id, me.id, 'settings', 'dayoff', '휴무일 추가', p_day::text || ' ' || nm, true);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.mgr_day_off_remove(p_day date) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me public.profiles; d public.days_off;
begin
  me := public._me(true);
  update public.days_off set removed_at = now() where day = p_day and removed_at is null returning * into d;
  if not found then raise exception 'not_found'; end if;
  perform public._log(me.id, me.id, 'settings', 'dayoff', '휴무일 삭제', d.day::text || ' ' || d.name, true);
  return jsonb_build_object('ok', true);
end $$;

revoke all on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.join_company(text, text),
  public.get_state(date),
  public.consent(boolean),
  public.clock(text, double precision, double precision, real, text, text),
  public.leave_request(text, date, date),
  public.leave_edit(uuid, text, date, date),
  public.leave_withdraw(uuid),
  public.leave_ask(uuid, text, text, date, date, text),
  public.leave_ask_withdraw(uuid),
  public.leave_calendar(date, date),
  public.days_off_list(),
  public.stats_days(date, date, boolean),
  public.fix_request(date, text, time, text, text),
  public.mark_seen(),
  public.set_name(text),
  public.mgr_leave_decide(uuid, boolean, text),
  public.mgr_leave_edit(uuid, text, date, date, text),
  public.mgr_ask_decide(uuid, boolean, text),
  public.mgr_fix_decide(uuid, boolean, text),
  public.mgr_settings(text, text, text, int),
  public.mgr_office(double precision, double precision),
  public.mgr_day_off_add(date, text),
  public.mgr_day_off_remove(date),
  public.mgr_member(uuid, text, boolean),
  public.mgr_reset_password(uuid, text)
to authenticated;
