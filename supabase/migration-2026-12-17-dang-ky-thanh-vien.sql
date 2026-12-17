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
-- Kho ảnh: chỉ ghi vào kyc/<uid của mình>/…, chỉ ảnh. Admin đã có policy
-- "gia-pha-media admin write" (toàn quyền) để xem/xóa.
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
-- 17/12/2026 (bổ sung) — Quyền xem giấy tờ xác minh + thông báo email
--
--  * Thư mục kyc/ của kho ảnh: chủ hồ sơ đọc được ảnh của mình, Admin đã đăng nhập
--    đọc/xóa được, Thành viên (kể cả tài khoản cá nhân đã duyệt) KHÔNG đọc được.
--  * Bản trước có "mật khẩu cấp 2": đã bỏ. Các lệnh drop bên dưới dọn sạch nếu đã chạy bản cũ.
--  * Cột notified_at: đánh dấu đã gửi email báo đăng ký mới cho Admin (chỉ máy chủ ghi,
--    người dùng thường không sửa được, tránh bị gọi gửi email lặp lại).
-- =====================================================================

alter table public.member_registrations add column if not exists consent_at timestamptz;
alter table public.member_registrations add column if not exists notified_at timestamptz;

-- Dọn bản "mật khẩu cấp 2" (nếu đã chạy trước đó).
drop policy if exists "gia-pha-media kyc lock select" on storage.objects;
drop policy if exists "gia-pha-media kyc lock update" on storage.objects;
drop policy if exists "gia-pha-media kyc lock delete" on storage.objects;
drop function if exists public.admin_lock_cccd();
drop function if exists public.admin_unlock_cccd(text);
drop function if exists public.admin_set_cccd_pin(text, text);
drop function if exists public.cccd_pin_status();
drop function if exists public.cccd_verify_pin(text);
drop function if exists public.cccd_unlocked();
drop table if exists public.cccd_unlocks;
drop table if exists public.admin_secrets;

-- Thành viên không đọc được thư mục kyc/ (Admin đọc/xóa nhờ policy "admin write" có sẵn).
drop policy if exists "gia-pha-media read" on storage.objects;
create policy "gia-pha-media read" on storage.objects
  for select to authenticated
  using (bucket_id = 'gia-pha-media'
         and public.current_role_name() in ('admin','member')
         and (storage.foldername(name))[1] is distinct from 'kyc');

-- Chủ hồ sơ đọc lại thư mục kyc/<uid của mình>/ (cần để tải ảnh lên không bị từ chối).
drop policy if exists "gia-pha-media kyc own select" on storage.objects;
create policy "gia-pha-media kyc own select" on storage.objects
  for select to authenticated
  using (bucket_id = 'gia-pha-media'
         and (storage.foldername(name))[1] = 'kyc'
         and (storage.foldername(name))[2] = auth.uid()::text);

-- notified_at chỉ máy chủ (service role, không có auth.uid()) mới ghi được.
create or replace function public.member_registrations_protect() returns trigger
language plpgsql as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.notified_at := null;
    else
      new.notified_at := old.notified_at;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists member_registrations_protect_trg on public.member_registrations;
create trigger member_registrations_protect_trg
  before insert or update on public.member_registrations
  for each row execute function public.member_registrations_protect();
