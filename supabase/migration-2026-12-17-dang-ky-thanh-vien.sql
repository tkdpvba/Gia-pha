-- =====================================================================
-- 17/12/2026 — Đăng ký thành viên có xác minh (tên thật + ảnh CCCD, Admin duyệt)
-- Chạy 1 lần trong Supabase → SQL Editor (chạy lại nhiều lần vẫn an toàn).
--
--  1) Bảng member_registrations: hồ sơ đăng ký (họ tên, SĐT, quan hệ, ảnh CCCD).
--  2) Chính sách kho ảnh: người mới đăng ký CHỈ được tải ảnh vào thư mục
--     kyc/<id của chính họ>/ ; chỉ Admin đọc/xóa được (kho vẫn riêng tư).
--  3) admin_decide_registration: Admin duyệt (cấp quyền Thành viên) hoặc từ chối.
--  4) admin_revoke_registration: Admin thu hồi quyền một tài khoản cá nhân.
--  5) admin_set_password: bỏ qua tài khoản cá nhân khi tìm tài khoản
--     Thành viên dùng chung (tránh báo "có nhiều tài khoản cùng quyền").
--
-- Tài khoản mới đăng ký chưa có role nên KHÔNG đọc được dữ liệu nào
-- (mọi bảng chỉ cho role admin/member). Quyền do Admin cấp khi duyệt.
-- =====================================================================

create table if not exists public.member_registrations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  phone text not null default '',
  email text not null default '',
  relation text not null default '',
  card_paths text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  note text not null default '',
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by text not null default ''
);

alter table public.member_registrations enable row level security;

-- Email lấy từ phiên đăng nhập, không tin giá trị client gửi.
create or replace function public.member_registrations_set_email() returns trigger
language plpgsql as $$
begin
  new.email := coalesce(auth.jwt() ->> 'email', new.email, '');
  return new;
end;
$$;
drop trigger if exists member_registrations_email on public.member_registrations;
create trigger member_registrations_email
  before insert on public.member_registrations
  for each row execute function public.member_registrations_set_email();

drop policy if exists "reg select own or admin" on public.member_registrations;
create policy "reg select own or admin" on public.member_registrations
  for select to authenticated
  using (user_id = auth.uid() or public.current_role_name() = 'admin');

drop policy if exists "reg insert own" on public.member_registrations;
create policy "reg insert own" on public.member_registrations
  for insert to authenticated
  with check (user_id = auth.uid() and status = 'pending'
              and public.current_role_name() not in ('admin', 'member'));

-- Chủ hồ sơ chỉ bổ sung ảnh khi còn "chờ duyệt"; không tự đổi trạng thái.
drop policy if exists "reg update own pending" on public.member_registrations;
create policy "reg update own pending" on public.member_registrations
  for update to authenticated
  using (user_id = auth.uid() and status = 'pending')
  with check (user_id = auth.uid() and status = 'pending');

drop policy if exists "reg admin all" on public.member_registrations;
create policy "reg admin all" on public.member_registrations
  for all to authenticated
  using (public.current_role_name() = 'admin')
  with check (public.current_role_name() = 'admin');

revoke all on public.member_registrations from anon, public;
grant select, insert, update, delete on public.member_registrations to authenticated;

-- ---------------------------------------------------------------------
-- Kho ảnh: chỉ ghi vào kyc/<uid của mình>/…, chỉ ảnh, không đọc lại được.
-- Admin đã có policy "gia-pha-media admin write" (toàn quyền) để xem/xóa.
-- ---------------------------------------------------------------------
drop policy if exists "gia-pha-media kyc insert" on storage.objects;
create policy "gia-pha-media kyc insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'gia-pha-media'
    and (storage.foldername(name))[1] = 'kyc'
    and (storage.foldername(name))[2] = auth.uid()::text
    and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
  );

-- ---------------------------------------------------------------------
-- Admin duyệt / từ chối. Trả về danh sách đường dẫn ảnh để app XÓA khỏi kho
-- (xóa bằng API kho ảnh, không xóa bằng SQL vì sẽ để lại file mồ côi).
-- ---------------------------------------------------------------------
create or replace function public.admin_decide_registration(
  p_user_id uuid, p_approve boolean, p_note text default ''
) returns text[]
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_reg public.member_registrations%rowtype;
begin
  if public.current_role_name() <> 'admin' then
    raise exception 'Chỉ Admin được duyệt đăng ký';
  end if;
  select * into v_reg from public.member_registrations where user_id = p_user_id for update;
  if not found then
    raise exception 'Không tìm thấy hồ sơ đăng ký';
  end if;
  if v_reg.status <> 'pending' then
    raise exception 'Hồ sơ này đã được xử lý rồi';
  end if;

  if p_approve then
    update auth.users
       set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
             || jsonb_build_object('role', 'member', 'account_type', 'individual'),
           updated_at = now()
     where id = p_user_id;
  end if;

  update public.member_registrations
     set status = case when p_approve then 'approved' else 'rejected' end,
         note = coalesce(p_note, ''),
         decided_at = now(),
         decided_by = 'Admin'
   where user_id = p_user_id;

  return v_reg.card_paths;
end;
$$;
revoke all on function public.admin_decide_registration(uuid, boolean, text) from public, anon;
grant execute on function public.admin_decide_registration(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------
-- Admin thu hồi quyền của một tài khoản cá nhân (không đụng tài khoản dùng chung).
-- Phiên đang mở có thể còn hiệu lực tới khi làm mới token (tối đa ~1 giờ).
-- ---------------------------------------------------------------------
create or replace function public.admin_revoke_registration(p_user_id uuid, p_note text default '')
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if public.current_role_name() <> 'admin' then
    raise exception 'Chỉ Admin được thu hồi quyền';
  end if;
  if not exists (select 1 from public.member_registrations where user_id = p_user_id) then
    raise exception 'Không phải tài khoản đăng ký cá nhân';
  end if;

  update auth.users
     set raw_app_meta_data = (coalesce(raw_app_meta_data, '{}'::jsonb) - 'role' - 'account_type'),
         updated_at = now()
   where id = p_user_id;

  update public.member_registrations
     set status = 'rejected',
         note = coalesce(nullif(p_note, ''), 'Đã thu hồi quyền'),
         decided_at = now(),
         decided_by = 'Admin'
   where user_id = p_user_id;

  begin
    delete from auth.refresh_tokens where user_id = p_user_id::text;
    delete from auth.sessions where user_id = p_user_id;
  exception when others then
    null;
  end;
end;
$$;
revoke all on function public.admin_revoke_registration(uuid, text) from public, anon;
grant execute on function public.admin_revoke_registration(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- admin_set_password: chỉ xét 2 tài khoản DÙNG CHUNG (không có account_type='individual').
-- ---------------------------------------------------------------------
create or replace function public.admin_set_password(p_target text, p_new_password text)
returns void
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_id uuid;
  v_count integer;
begin
  if public.current_role_name() <> 'admin' then
    raise exception 'Chỉ Admin được đổi mật khẩu';
  end if;
  if p_target not in ('admin', 'member') then
    raise exception 'Tài khoản không hợp lệ';
  end if;
  if length(coalesce(p_new_password, '')) < 8 then
    raise exception 'Mật khẩu mới tối thiểu 8 ký tự';
  end if;

  select count(*), min(id::text)::uuid into v_count, v_id
  from auth.users
  where raw_app_meta_data ->> 'role' = p_target
    and coalesce(raw_app_meta_data ->> 'account_type', '') <> 'individual';
  if v_count = 0 then
    raise exception 'Không tìm thấy tài khoản %', p_target;
  elsif v_count > 1 then
    raise exception 'Có % tài khoản cùng quyền %, hãy để lại đúng 1 tài khoản mỗi quyền', v_count, p_target;
  end if;

  if exists (
    select 1 from auth.users
    where coalesce(raw_app_meta_data ->> 'role', '') in ('admin', 'member')
      and coalesce(raw_app_meta_data ->> 'account_type', '') <> 'individual'
      and raw_app_meta_data ->> 'role' <> p_target
      and encrypted_password = extensions.crypt(p_new_password, encrypted_password)
  ) then
    raise exception 'Mật khẩu này đang dùng cho tài khoản còn lại, hãy chọn mật khẩu khác';
  end if;

  update auth.users
     set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = v_id;

  begin
    delete from auth.refresh_tokens
     where user_id = v_id::text
       and session_id is distinct from nullif(auth.jwt() ->> 'session_id', '')::uuid;
    delete from auth.sessions
     where user_id = v_id
       and id is distinct from nullif(auth.jwt() ->> 'session_id', '')::uuid;
  exception when others then
    null;
  end;
end;
$$;
revoke all on function public.admin_set_password(text, text) from public, anon;
grant execute on function public.admin_set_password(text, text) to authenticated;

-- =====================================================================
-- 17/12/2026 (bổ sung) — MẬT KHẨU CẤP 2 để Admin xem ảnh CCCD
--
--  * Kiểm tra ở MÁY CHỦ (không phải chỉ giấu nút trên giao diện): ảnh trong
--    thư mục kyc/ của kho chỉ đọc/xóa được khi Admin vừa nhập đúng mật khẩu
--    cấp 2 (mở khóa 10 phút, tự khóa lại). Nhập sai 5 lần thì khóa 15 phút.
--  * Mật khẩu cấp 2 lưu dạng băm (bcrypt), tạo lần đầu ngay trong app.
--  * Quên mật khẩu cấp 2: chạy trong SQL Editor
--        delete from public.admin_secrets where key = 'cccd_pin';
--    rồi vào app tạo mật khẩu cấp 2 mới (ảnh CCCD không mất).
--  * Thành viên (kể cả tài khoản cá nhân đã duyệt) KHÔNG đọc được thư mục kyc/.
-- =====================================================================

alter table public.member_registrations add column if not exists consent_at timestamptz;

create table if not exists public.admin_secrets (
  key text primary key,
  value text not null default '',
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.admin_secrets enable row level security;
revoke all on public.admin_secrets from anon, authenticated, public;

create table if not exists public.cccd_unlocks (
  user_id uuid primary key,
  expires_at timestamptz not null
);
alter table public.cccd_unlocks enable row level security;
revoke all on public.cccd_unlocks from anon, authenticated, public;

-- Admin đang trong thời gian mở khóa?
create or replace function public.cccd_unlocked() returns boolean
language sql stable security definer
set search_path = public
as $$
  select public.current_role_name() = 'admin'
     and exists (select 1 from public.cccd_unlocks u
                 where u.user_id = auth.uid() and u.expires_at > now())
$$;
revoke all on function public.cccd_unlocked() from public, anon;
grant execute on function public.cccd_unlocked() to authenticated;

-- Thành viên không đọc được thư mục kyc/ (chỉ chủ hồ sơ đọc lại ảnh của chính mình).
drop policy if exists "gia-pha-media read" on storage.objects;
create policy "gia-pha-media read" on storage.objects
  for select to authenticated
  using (bucket_id = 'gia-pha-media'
         and public.current_role_name() in ('admin','member')
         and (storage.foldername(name))[1] is distinct from 'kyc');

drop policy if exists "gia-pha-media kyc own select" on storage.objects;
create policy "gia-pha-media kyc own select" on storage.objects
  for select to authenticated
  using (bucket_id = 'gia-pha-media'
         and (storage.foldername(name))[1] = 'kyc'
         and (storage.foldername(name))[2] = auth.uid()::text);

-- Khóa cứng (RESTRICTIVE = luôn phải thỏa thêm điều kiện này, bất kể policy khác):
-- đọc/sửa/xóa ảnh trong kyc/ chỉ khi Admin đã mở khóa bằng mật khẩu cấp 2
-- (riêng chủ hồ sơ vẫn đọc được thư mục của chính mình).
drop policy if exists "gia-pha-media kyc lock select" on storage.objects;
create policy "gia-pha-media kyc lock select" on storage.objects
  as restrictive for select to authenticated
  using (bucket_id <> 'gia-pha-media'
         or (storage.foldername(name))[1] is distinct from 'kyc'
         or (storage.foldername(name))[2] = auth.uid()::text
         or public.cccd_unlocked());

drop policy if exists "gia-pha-media kyc lock update" on storage.objects;
create policy "gia-pha-media kyc lock update" on storage.objects
  as restrictive for update to authenticated
  using (bucket_id <> 'gia-pha-media'
         or (storage.foldername(name))[1] is distinct from 'kyc'
         or public.cccd_unlocked());

drop policy if exists "gia-pha-media kyc lock delete" on storage.objects;
create policy "gia-pha-media kyc lock delete" on storage.objects
  as restrictive for delete to authenticated
  using (bucket_id <> 'gia-pha-media'
         or (storage.foldername(name))[1] is distinct from 'kyc'
         or public.cccd_unlocked());

-- Kiểm tra mật khẩu cấp 2 + đếm số lần sai (chỉ các hàm bên dưới gọi, không cấp cho người dùng).
create or replace function public.cccd_verify_pin(p_pin text) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v public.admin_secrets%rowtype;
  v_fail integer;
begin
  select * into v from public.admin_secrets where key = 'cccd_pin' for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'no_pin', 'message', 'Chưa tạo mật khẩu cấp 2.');
  end if;
  if v.locked_until is not null and v.locked_until > now() then
    return jsonb_build_object('ok', false, 'code', 'locked',
      'message', format('Nhập sai nhiều lần. Thử lại sau %s phút.',
                        greatest(1, ceil(extract(epoch from (v.locked_until - now())) / 60)::int)));
  end if;
  if v.value = extensions.crypt(coalesce(p_pin, ''), v.value) then
    update public.admin_secrets set failed_attempts = 0, locked_until = null where key = 'cccd_pin';
    return jsonb_build_object('ok', true);
  end if;
  v_fail := v.failed_attempts + 1;
  if v_fail >= 5 then
    update public.admin_secrets
       set failed_attempts = 0, locked_until = now() + interval '15 minutes' where key = 'cccd_pin';
    return jsonb_build_object('ok', false, 'code', 'locked',
      'message', 'Sai 5 lần. Đã khóa 15 phút.');
  end if;
  update public.admin_secrets set failed_attempts = v_fail where key = 'cccd_pin';
  return jsonb_build_object('ok', false, 'code', 'wrong',
    'message', format('Sai mật khẩu cấp 2. Còn %s lần thử.', 5 - v_fail));
end;
$$;
revoke all on function public.cccd_verify_pin(text) from public, anon, authenticated;

create or replace function public.cccd_pin_status() returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_role_name() <> 'admin' then
    raise exception 'Chỉ Admin';
  end if;
  return jsonb_build_object(
    'has_pin', exists (select 1 from public.admin_secrets where key = 'cccd_pin'),
    'unlocked_until', (select expires_at from public.cccd_unlocks
                        where user_id = auth.uid() and expires_at > now()),
    'locked_until', (select locked_until from public.admin_secrets
                      where key = 'cccd_pin' and locked_until > now())
  );
end;
$$;
revoke all on function public.cccd_pin_status() from public, anon;
grant execute on function public.cccd_pin_status() to authenticated;

-- Tạo lần đầu (p_old bỏ qua) hoặc đổi (phải đúng mật khẩu cũ).
create or replace function public.admin_set_cccd_pin(p_old text, p_new text) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_check jsonb;
begin
  if public.current_role_name() <> 'admin' then
    raise exception 'Chỉ Admin';
  end if;
  if length(coalesce(p_new, '')) < 6 then
    return jsonb_build_object('ok', false, 'code', 'short', 'message', 'Mật khẩu cấp 2 tối thiểu 6 ký tự.');
  end if;
  if exists (select 1 from public.admin_secrets where key = 'cccd_pin') then
    v_check := public.cccd_verify_pin(p_old);
    if not coalesce((v_check ->> 'ok')::boolean, false) then
      return v_check;
    end if;
  end if;
  insert into public.admin_secrets (key, value, failed_attempts, locked_until, updated_at)
  values ('cccd_pin', extensions.crypt(p_new, extensions.gen_salt('bf')), 0, null, now())
  on conflict (key) do update
    set value = excluded.value, failed_attempts = 0, locked_until = null, updated_at = now();
  delete from public.cccd_unlocks;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_set_cccd_pin(text, text) from public, anon;
grant execute on function public.admin_set_cccd_pin(text, text) to authenticated;

create or replace function public.admin_unlock_cccd(p_pin text) returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_check jsonb;
  v_until timestamptz;
begin
  if public.current_role_name() <> 'admin' then
    raise exception 'Chỉ Admin';
  end if;
  v_check := public.cccd_verify_pin(p_pin);
  if not coalesce((v_check ->> 'ok')::boolean, false) then
    return v_check;
  end if;
  v_until := now() + interval '10 minutes';
  insert into public.cccd_unlocks (user_id, expires_at) values (auth.uid(), v_until)
  on conflict (user_id) do update set expires_at = excluded.expires_at;
  return jsonb_build_object('ok', true, 'unlocked_until', v_until);
end;
$$;
revoke all on function public.admin_unlock_cccd(text) from public, anon;
grant execute on function public.admin_unlock_cccd(text) to authenticated;

create or replace function public.admin_lock_cccd() returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.current_role_name() <> 'admin' then
    raise exception 'Chỉ Admin';
  end if;
  delete from public.cccd_unlocks where user_id = auth.uid();
end;
$$;
revoke all on function public.admin_lock_cccd() from public, anon;
grant execute on function public.admin_lock_cccd() to authenticated;
