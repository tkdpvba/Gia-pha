-- =====================================================================
-- 18/12/2026 — Trang chào công khai (màn hình khi chưa đăng nhập)
-- Chạy 1 lần trong Supabase → SQL Editor (chạy lại nhiều lần vẫn an toàn).
--
-- Khách chưa đăng nhập vẫn KHÔNG đọc được bảng nào. Hàm này (security
-- definer) chỉ trả về một lượng thông tin rất nhỏ cho trang chào:
--   - tên họ + câu đối trong Cài đặt chung
--   - tổng số người, số người còn sống, số đời
--   - tối đa 12 người đã mất có ngày giỗ âm nằm trong danh sách ngày
--     (D/M) mà trang chào gửi lên (chỉ các ngày trong ~6 tuần tới):
--     chỉ trả họ tên + ngày giỗ + đời, không trả ảnh, địa chỉ, SĐT...
-- Muốn tắt hẳn phần công khai: chạy dòng "revoke" ở cuối file.
-- =====================================================================

create or replace function public.public_landing_info(p_gio text[] default '{}')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ten_ho text := '';
  v_trai text := '';
  v_phai text := '';
  v_total integer := 0;
  v_living integer := 0;
  v_gen integer := 0;
  v_gio jsonb := '[]'::jsonb;
begin
  select coalesce(ten_ho, ''), coalesce(cau_doi_trai, ''), coalesce(cau_doi_phai, '')
    into v_ten_ho, v_trai, v_phai
    from public.app_settings where id = 'default';

  select count(*),
         count(*) filter (where trang_thai = 'con_song'),
         coalesce(max(doi), 0)
    into v_total, v_living, v_gen
    from public.members;

  -- Chỉ nhận tối đa 60 ngày; so khớp D/M bỏ số 0 đầu ("09/01" = "9/1").
  -- Xếp theo thứ tự ngày trong danh sách gửi lên (gần nhất trước) rồi mới cắt 12.
  select coalesce(jsonb_agg(jsonb_build_object('ho_ten', y.ho_ten, 'ngay_gio_am', y.ngay_gio_am, 'doi', y.doi)
                            order by y.pos, y.doi, y.ho_ten), '[]'::jsonb) into v_gio
  from (
    select x.ho_ten, x.ngay_gio_am, x.doi, x.pos
    from (
      select m.ho_ten, btrim(m.ngay_gio_am) as ngay_gio_am, m.doi,
             array_position(p_gio[1:60],
               regexp_replace(btrim(m.ngay_gio_am), '(^|/)0+([0-9])', '\1\2', 'g')) as pos
      from public.members m
      where m.trang_thai = 'da_mat' and m.ngay_gio_am <> ''
    ) x
    where x.pos is not null
    order by x.pos, x.doi, x.ho_ten
    limit 12
  ) y;

  return jsonb_build_object(
    'ten_ho', v_ten_ho,
    'cau_doi_trai', v_trai,
    'cau_doi_phai', v_phai,
    'total', v_total,
    'living', v_living,
    'generations', v_gen,
    'gio', v_gio
  );
end;
$$;

revoke all on function public.public_landing_info(text[]) from public;
grant execute on function public.public_landing_info(text[]) to anon, authenticated;

-- Muốn tắt phần công khai (trang chào sẽ chỉ còn ngày hôm nay + nút đăng nhập):
-- revoke execute on function public.public_landing_info(text[]) from anon;
