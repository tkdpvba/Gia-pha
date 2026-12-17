// Báo email cho Admin khi có người đăng ký thành viên mới.
//
// Trình duyệt của người vừa đăng ký gọi POST /api/notify-registration kèm
// Authorization: Bearer <access token của chính họ> sau khi hồ sơ đã lưu.
// Máy chủ:
//   1. Hỏi Supabase xem token đó là ai (không tin dữ liệu client gửi lên).
//   2. Đọc hồ sơ của người đó (bằng khóa server), chỉ gửi nếu hồ sơ đang chờ duyệt
//      và chưa gửi email lần nào (cột notified_at), rồi đánh dấu đã gửi.
//   3. Gửi 1 email qua Resend tới Admin. Email KHÔNG kèm ảnh giấy tờ.
// Chưa cấu hình thì trả 200 {skipped} và không lỗi: Admin vẫn thấy hồ sơ trong app.
//
// Biến môi trường (Vercel → Settings → Environment Variables, loại Production):
//   RESEND_API_KEY                khóa Resend (bắt buộc để gửi email)
//   SUPABASE_URL                  địa chỉ dự án Supabase (biến server, không tiền tố VITE_)
//   SUPABASE_SERVICE_ROLE_KEY     khóa service_role (CHỈ đặt trên Vercel, không để lộ)
//   REGISTRATION_NOTIFY_EMAIL     email nhận thông báo (mặc định tkd.pvba@gmail.com)
//   REMINDER_FROM_EMAIL           địa chỉ gửi đã xác thực trên Resend (mặc định
//                                 onboarding@resend.dev: chỉ gửi được tới email chủ tài khoản Resend)

const DEFAULT_NOTIFY_EMAIL = 'tkd.pvba@gmail.com';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

interface RegRow {
  full_name: string;
  phone: string;
  email: string;
  relation: string;
  status: string;
  created_at: string;
  notified_at: string | null;
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method-not-allowed' }, 405);

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const resendKey = process.env.RESEND_API_KEY || '';
  if (!supabaseUrl || !serviceKey || !resendKey) {
    return json({ skipped: 'chua-cau-hinh-email' });
  }

  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return json({ error: 'unauthorized' }, 401);

  // 1) Token này là của ai?
  let userId = '';
  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return json({ error: 'unauthorized' }, 401);
    userId = ((await res.json()) as { id?: string }).id || '';
  } catch {
    return json({ error: 'khong-kiem-tra-duoc-phien' }, 502);
  }
  if (!userId) return json({ error: 'unauthorized' }, 401);

  const sbHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

  // 2) Hồ sơ của người đó: phải đang chờ duyệt và chưa báo lần nào.
  let reg: RegRow | undefined;
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/member_registrations?user_id=eq.${encodeURIComponent(userId)}&select=full_name,phone,email,relation,status,created_at,notified_at`,
      { headers: sbHeaders },
    );
    if (!res.ok) return json({ skipped: 'chua-co-bang-dang-ky', status: res.status });
    reg = ((await res.json()) as RegRow[])[0];
  } catch {
    return json({ error: 'khong-doc-duoc-ho-so' }, 502);
  }
  if (!reg) return json({ skipped: 'khong-co-ho-so' });
  if (reg.status !== 'pending') return json({ skipped: 'ho-so-khong-cho-duyet' });
  if (reg.notified_at) return json({ skipped: 'da-bao-roi' });

  // Đánh dấu trước khi gửi: hai lần gọi gần nhau thì chỉ một lần được gửi.
  try {
    const res = await fetch(
      `${supabaseUrl}/rest/v1/member_registrations?user_id=eq.${encodeURIComponent(userId)}&notified_at=is.null`,
      {
        method: 'PATCH',
        headers: { ...sbHeaders, 'content-type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ notified_at: new Date().toISOString() }),
      },
    );
    if (!res.ok) return json({ skipped: 'chua-co-cot-notified_at', status: res.status });
    const rows = (await res.json()) as unknown[];
    if (rows.length === 0) return json({ skipped: 'da-bao-roi' });
  } catch {
    return json({ error: 'khong-danh-dau-duoc' }, 502);
  }

  // 3) Gửi email.
  const to = (process.env.REGISTRATION_NOTIFY_EMAIL || DEFAULT_NOTIFY_EMAIL).trim();
  const from = process.env.REMINDER_FROM_EMAIL || 'Gia phả dòng tộc <onboarding@resend.dev>';
  const when = new Date(reg.created_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const subject = `Có người đăng ký thành viên gia phả: ${reg.full_name}`;
  const text = [
    'Kính gửi trưởng họ,',
    '',
    'Có một hồ sơ đăng ký thành viên mới đang chờ bạn duyệt:',
    '',
    `- Họ tên: ${reg.full_name}`,
    `- Email: ${reg.email}`,
    `- Số điện thoại: ${reg.phone}`,
    `- Quan hệ trong họ: ${reg.relation || '(không ghi)'}`,
    `- Gửi lúc: ${when}`,
    '',
    'Cách duyệt: đăng nhập Admin → nút "Duyệt" → tab "Đăng ký thành viên" → xem giấy tờ xác minh → bấm Duyệt hoặc Từ chối.',
    '',
    'Email này không kèm ảnh giấy tờ.',
  ].join('\n');

  const sendRes = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${resendKey}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, text }),
  });
  if (!sendRes.ok) {
    // Gửi lỗi thì bỏ dấu đã báo để lần sau còn thử lại được.
    await fetch(
      `${supabaseUrl}/rest/v1/member_registrations?user_id=eq.${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        headers: { ...sbHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({ notified_at: null }),
      },
    ).catch(() => undefined);
    const detail = await sendRes.text().catch(() => '');
    return json({ error: 'gui-email-that-bai', status: sendRes.status, detail: detail.slice(0, 300) }, 502);
  }
  return json({ ok: true });
}
