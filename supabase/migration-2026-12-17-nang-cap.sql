-- =====================================================================
-- Migration 17/12/2026: nâng cấp gia phả
--   1) Thêm 3 cột người: biet_danh (biệt danh), noi_an_tang (nơi an táng),
--      link_ban_do (link bản đồ phần mộ).
--   2) Cho phép ảnh mộ: member_media.kind thêm giá trị 'grave'.
--   3) Hàm lưu public.save_members ghi thêm 3 cột mới.
--   4) Hàm admin_set_password: Admin đổi mật khẩu Thành viên/Admin trong app.
-- Chạy 1 lần trong Supabase → SQL Editor (bấm Run). Chạy lại vẫn an toàn.
-- Không đụng tới dữ liệu hiện có.
-- =====================================================================

alter table public.members add column if not exists biet_danh text not null default '';
alter table public.members add column if not exists noi_an_tang text not null default '';
alter table public.members add column if not exists link_ban_do text not null default '';
alter table public.members add column if not exists nguyen_quan text not null default '';

alter table public.member_media drop constraint if exists member_media_kind_check;
alter table public.member_media add constraint member_media_kind_check
  check (kind in ('avatar', 'photo', 'audio', 'grave'));

create or replace function public.save_members(rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  r_id text;
  r_expected_version integer;
  v_new_version integer;
  v_current_version integer;
  v_ord bigint;
  v_doi integer;
  v_vai_tro text;
  v_id_bo text;
  v_id_chong text;
  v_id_me text;
  v_note text;
  v_rule text;
  v_msg text;
  ref_vai_tro text;
  ref_doi integer;
  v_seen text[];
  v_cur text;
  v_next text;
  v_guard integer;
  results jsonb := '[]'::jsonb;
begin
  if public.current_role_name() <> 'admin' then
    raise exception 'Chi Admin duoc luu';
  end if;
  -- rows null / không phải mảng -> không có gì để lưu.
  if rows is null or jsonb_typeof(rows) <> 'array' then
    return results;
  end if;

  for r, v_ord in
    select elem.value, elem.ord
    from jsonb_array_elements(rows) with ordinality as elem(value, ord)
    order by elem.ord
  loop
    r_id := coalesce(r ->> 'id', '');
    r_expected_version := nullif(r ->> 'expected_version', '')::integer;
    v_new_version := null;
    v_current_version := null;

    -- Mục 3: kiểm tra R1/R2/R3/R7 phía máy chủ. Vi phạm -> không ghi
    -- dòng này, trả reason='data_rule' kèm rule + message. Admin bỏ qua
    -- có lý do: last_change_note chứa tiền tố "[Bỏ qua R3 <id>: ...]"
    -- (app ghi) thì cho qua đúng quy tắc đó, lý do nằm trong nhật ký.
    v_doi := coalesce(nullif(r ->> 'doi', '')::integer, 1);
    v_vai_tro := coalesce(r ->> 'vai_tro', 'xuat_dinh');
    v_id_bo := coalesce(r ->> 'id_bo', '');
    v_id_chong := coalesce(r ->> 'id_chong', '');
    v_id_me := coalesce(r ->> 'id_me', '');
    v_note := coalesce(r ->> 'last_change_note', '');
    v_rule := null;
    v_msg := null;

    -- R1: thiếu id / trùng id trong cùng đợt ghi.
    if r_id = '' then
      v_rule := 'R1'; v_msg := 'Thiếu id.';
    elsif v_id_bo = r_id and r_id <> '' then
      v_rule := 'R7'; v_msg := 'Tự làm bố/mẹ của chính mình (vòng lặp bố-con).';
    end if;

    -- R2/R3: chồng (vợ) hoặc bố (con). Tra người tham chiếu trong đợt
    -- ghi trước (nhập CSV thêm cả bố lẫn con), không có mới tra bảng.
    if v_rule is null and v_vai_tro in ('vo_dau', 'con_re') then
      if v_id_chong = '' then
        v_rule := 'R2'; v_msg := case when v_vai_tro = 'con_re' then 'Con rể chưa gắn id_chong (vợ).' else 'Vợ/con dâu chưa gắn id_chong.' end;
      else
        select e.value ->> 'vai_tro', nullif(e.value ->> 'doi', '')::integer
          into ref_vai_tro, ref_doi
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_id_chong limit 1;
        if not found then
          select vai_tro, doi into ref_vai_tro, ref_doi
            from public.members where id = v_id_chong;
        end if;
        if ref_vai_tro is null then
          v_rule := 'R2'; v_msg := 'id_chong "' || v_id_chong || '" không tồn tại.';
        elsif (v_vai_tro = 'con_re' and ref_vai_tro <> 'con_gai')
           or (v_vai_tro <> 'con_re' and ref_vai_tro <> 'xuat_dinh') then
          v_rule := 'R2';
          v_msg := case when v_vai_tro = 'con_re'
            then 'Vợ "' || v_id_chong || '" của con rể không phải con_gai.'
            else 'Chồng "' || v_id_chong || '" không phải xuat_dinh.' end;
        elsif ref_doi <> v_doi then
          v_rule := 'R3'; v_msg := 'Đời vợ/chồng (' || v_doi || ') lệch đời người gắn vào (' || ref_doi || ').';
        end if;
      end if;
    elsif v_rule is null and v_doi > 1 then
      if v_id_bo = '' then
        v_rule := 'R2'; v_msg := 'Đời ' || v_doi || ' chưa gắn id_bo.';
      else
        select e.value ->> 'vai_tro', nullif(e.value ->> 'doi', '')::integer
          into ref_vai_tro, ref_doi
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_id_bo limit 1;
        if not found then
          select vai_tro, doi into ref_vai_tro, ref_doi
            from public.members where id = v_id_bo;
        end if;
        if ref_vai_tro is null then
          v_rule := 'R2'; v_msg := 'id_bo "' || v_id_bo || '" không tồn tại.';
        elsif ref_vai_tro in ('vo_dau', 'con_re') then
          v_rule := 'R2'; v_msg := 'Bố "' || v_id_bo || '" là ' || ref_vai_tro || ', sai vai trò.';
        elsif ref_doi <> v_doi - 1 then
          -- bố con_gai = nối theo mẹ (HỢI-HOA): hợp lệ, vẫn kiểm đời.
          v_rule := 'R3';
          v_msg := 'Đời con (' || v_doi || ') khác đời bố/mẹ + 1 (' || (ref_doi + 1) || ').';
        end if;
      end if;
    end if;

    -- R2/R3: mẹ (id_me). Mẹ không phải vợ của bố chỉ cảnh báo phía app,
    -- máy chủ không chặn.
    if v_rule is null and v_id_me <> '' then
      if v_id_me = r_id then
        v_rule := 'R2'; v_msg := 'id_me trỏ về chính mình.';
      else
        select e.value ->> 'vai_tro', nullif(e.value ->> 'doi', '')::integer
          into ref_vai_tro, ref_doi
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_id_me limit 1;
        if not found then
          select vai_tro, doi into ref_vai_tro, ref_doi
            from public.members where id = v_id_me;
        end if;
        if ref_vai_tro is null then
          v_rule := 'R2'; v_msg := 'id_me "' || v_id_me || '" không tồn tại.';
        elsif ref_vai_tro = 'vo_dau' or (ref_vai_tro = 'con_gai' and v_id_bo = v_id_me) then
          if ref_doi <> v_doi - 1 then
            v_rule := 'R3';
            v_msg := 'Đời con (' || v_doi || ') khác đời mẹ + 1 (' || (ref_doi + 1) || ').';
          end if;
        else
          v_rule := 'R2';
          v_msg := 'Mẹ "' || v_id_me || '" phải là vo_dau hoặc mẹ con_gai nối theo mẹ.';
        end if;
      end if;
    end if;

    -- R7: vòng lặp bố-con (đi theo id_bo trong đợt ghi + bảng).
    if v_rule is null and v_id_bo <> '' then
      v_seen := array[r_id];
      v_cur := v_id_bo;
      v_guard := 0;
      while v_cur <> '' and v_guard < 200 loop
        v_guard := v_guard + 1;
        if v_cur = any(v_seen) then
          v_rule := 'R7';
          v_msg := 'Vòng lặp bố-con qua "' || v_cur || '".';
          exit;
        end if;
        v_seen := v_seen || v_cur;
        select coalesce(e.value ->> 'id_bo', '') into v_next
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_cur limit 1;
        if not found then
          select coalesce(id_bo, '') into v_next
            from public.members where id = v_cur;
        end if;
        v_cur := coalesce(v_next, '');
        v_next := null;
      end loop;
    end if;

    if v_rule is not null
       and v_note not like '%[Bỏ qua ' || v_rule || ' %' then
      results := results || jsonb_build_object(
        'id', r_id, 'ok', false, 'reason', 'data_rule',
        'rule', v_rule, 'message', v_msg);
      continue;
    end if;

    if r_expected_version is null then
      -- Người mới: trùng id thì ON CONFLICT bỏ qua, không ghi đè.
      insert into public.members (
        id, ho_ten, vai_tro, gioi_tinh, doi, id_bo, id_chong, thu_tu,
        trang_thai, nam_sinh, ngay_mat, ngay_gio_am, thong_tin_chong,
        nghe_nghiep, noi_cong_tac, hoc_vi, hoc_ham, giai_thuong,
        so_dien_thoai, dia_chi, ghi_chu, chua_xac_minh, id_me,
        biet_danh, noi_an_tang, link_ban_do, nguyen_quan,
        xac_nhan, xac_nhan_boi, xac_nhan_luc,
        last_changed_by, last_change_source, last_change_note,
        last_batch_id, last_request_id,
        version, updated_at
      ) values (
        r_id,
        coalesce(r ->> 'ho_ten', ''),
        coalesce(r ->> 'vai_tro', 'xuat_dinh'),
        coalesce(r ->> 'gioi_tinh', 'Nam'),
        coalesce(nullif(r ->> 'doi', '')::integer, 1),
        coalesce(r ->> 'id_bo', ''),
        coalesce(r ->> 'id_chong', ''),
        coalesce(nullif(r ->> 'thu_tu', '')::integer, 1),
        coalesce(r ->> 'trang_thai', 'con_song'),
        coalesce(r ->> 'nam_sinh', ''),
        coalesce(r ->> 'ngay_mat', ''),
        coalesce(r ->> 'ngay_gio_am', ''),
        coalesce(r ->> 'thong_tin_chong', ''),
        coalesce(r ->> 'nghe_nghiep', ''),
        coalesce(r ->> 'noi_cong_tac', ''),
        coalesce(r ->> 'hoc_vi', ''),
        coalesce(r ->> 'hoc_ham', ''),
        coalesce(r ->> 'giai_thuong', ''),
        coalesce(r ->> 'so_dien_thoai', ''),
        coalesce(r ->> 'dia_chi', ''),
        coalesce(r ->> 'ghi_chu', ''),
        coalesce(lower(r ->> 'chua_xac_minh') in ('true', 't', '1', 'yes'), false),
        coalesce(r ->> 'id_me', ''),
        coalesce(r ->> 'biet_danh', ''),
        coalesce(r ->> 'noi_an_tang', ''),
        coalesce(r ->> 'link_ban_do', ''),
        coalesce(r ->> 'nguyen_quan', ''),
        case when coalesce(r ->> 'xac_nhan', 'chua') in ('chua', 'cho_duyet', 'da_xac_nhan', 'tranh_chap')
             then r ->> 'xac_nhan' else 'chua' end,
        coalesce(r ->> 'xac_nhan_boi', ''),
        nullif(r ->> 'xac_nhan_luc', '')::timestamptz,
        coalesce(r ->> 'last_changed_by', ''),
        coalesce(r ->> 'last_change_source', ''),
        coalesce(r ->> 'last_change_note', ''),
        coalesce(r ->> 'last_batch_id', ''),
        coalesce(r ->> 'last_request_id', ''),
        1, now()
      )
      on conflict (id) do nothing
      returning version into v_new_version;

      if v_new_version is not null then
        results := results || jsonb_build_object(
          'id', r_id, 'ok', true, 'new_version', v_new_version);
      else
        results := results || jsonb_build_object(
          'id', r_id, 'ok', false, 'reason', 'exists');
      end if;
    else
      -- Người đã có: chỉ cập nhật khi version còn khớp bản app đã đọc.
      update public.members set
        id = r_id,
        ho_ten = coalesce(r ->> 'ho_ten', ''),
        vai_tro = coalesce(r ->> 'vai_tro', 'xuat_dinh'),
        gioi_tinh = coalesce(r ->> 'gioi_tinh', 'Nam'),
        doi = coalesce(nullif(r ->> 'doi', '')::integer, 1),
        id_bo = coalesce(r ->> 'id_bo', ''),
        id_chong = coalesce(r ->> 'id_chong', ''),
        thu_tu = coalesce(nullif(r ->> 'thu_tu', '')::integer, 1),
        trang_thai = coalesce(r ->> 'trang_thai', 'con_song'),
        nam_sinh = coalesce(r ->> 'nam_sinh', ''),
        ngay_mat = coalesce(r ->> 'ngay_mat', ''),
        ngay_gio_am = coalesce(r ->> 'ngay_gio_am', ''),
        thong_tin_chong = coalesce(r ->> 'thong_tin_chong', ''),
        nghe_nghiep = coalesce(r ->> 'nghe_nghiep', ''),
        noi_cong_tac = coalesce(r ->> 'noi_cong_tac', ''),
        hoc_vi = coalesce(r ->> 'hoc_vi', ''),
        hoc_ham = coalesce(r ->> 'hoc_ham', ''),
        giai_thuong = coalesce(r ->> 'giai_thuong', ''),
        so_dien_thoai = coalesce(r ->> 'so_dien_thoai', ''),
        dia_chi = coalesce(r ->> 'dia_chi', ''),
        ghi_chu = coalesce(r ->> 'ghi_chu', ''),
        chua_xac_minh = coalesce(lower(r ->> 'chua_xac_minh') in ('true', 't', '1', 'yes'), false),
        id_me = coalesce(r ->> 'id_me', ''),
        -- 3 cột bổ sung: app cũ không gửi thì giữ nguyên giá trị đang có.
        biet_danh = case when r ? 'biet_danh' then coalesce(r ->> 'biet_danh', '') else biet_danh end,
        noi_an_tang = case when r ? 'noi_an_tang' then coalesce(r ->> 'noi_an_tang', '') else noi_an_tang end,
        link_ban_do = case when r ? 'link_ban_do' then coalesce(r ->> 'link_ban_do', '') else link_ban_do end,
        nguyen_quan = case when r ? 'nguyen_quan' then coalesce(r ->> 'nguyen_quan', '') else nguyen_quan end,
        -- Mục 4: giữ trạng thái xác nhận app gửi kèm; app cũ không gửi
        -- 3 cột này thì giữ nguyên giá trị đang có (không xóa xác nhận).
        xac_nhan = case
          when r ? 'xac_nhan' and coalesce(r ->> 'xac_nhan', 'chua') in ('chua', 'cho_duyet', 'da_xac_nhan', 'tranh_chap')
            then r ->> 'xac_nhan'
          when r ? 'xac_nhan' then 'chua'
          else xac_nhan end,
        xac_nhan_boi = case when r ? 'xac_nhan_boi' then coalesce(r ->> 'xac_nhan_boi', '') else xac_nhan_boi end,
        xac_nhan_luc = case when r ? 'xac_nhan_luc' then nullif(r ->> 'xac_nhan_luc', '')::timestamptz else xac_nhan_luc end,
        last_changed_by = coalesce(r ->> 'last_changed_by', ''),
        last_change_source = coalesce(r ->> 'last_change_source', ''),
        last_change_note = coalesce(r ->> 'last_change_note', ''),
        last_batch_id = coalesce(r ->> 'last_batch_id', ''),
        last_request_id = coalesce(r ->> 'last_request_id', ''),
        version = version + 1,
        updated_at = now()
      where id = r_id and version = r_expected_version
      returning version into v_new_version;

      if v_new_version is not null then
        results := results || jsonb_build_object(
          'id', r_id, 'ok', true, 'new_version', v_new_version);
      else
        select version into v_current_version
        from public.members where id = r_id;
        if v_current_version is not null then
          results := results || jsonb_build_object(
            'id', r_id, 'ok', false, 'reason', 'version_conflict',
            'current_version', v_current_version);
        else
          results := results || jsonb_build_object(
            'id', r_id, 'ok', false, 'reason', 'missing');
        end if;
      end if;
    end if;
  end loop;

  return results;
end;
$$;

revoke all on function public.save_members(jsonb) from public, anon;
grant execute on function public.save_members(jsonb) to authenticated;

-- =====================================================================
-- Đổi mật khẩu 2 tài khoản đăng nhập ngay trong app (12/2026).
-- Chỉ Admin gọi được. Tài khoản tìm theo app_metadata.role ('admin' | 'member'),
-- nên không cần biết email. Mật khẩu 2 tài khoản không được trùng nhau
-- (app chỉ có một ô mật khẩu, thử Admin trước rồi tới Thành viên).
-- =====================================================================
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

  -- Đăng xuất các phiên cũ của tài khoản vừa đổi (giữ phiên của chính Admin đang thao tác).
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
