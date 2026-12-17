import { supabase } from './supabase';
import { MEDIA_BUCKET, compressImage } from '../utils/media';

/**
 * Đăng ký thành viên có xác minh (tên thật + ảnh CCCD) và các thao tác Admin:
 * duyệt/từ chối/thu hồi, mật khẩu cấp 2 để xem ảnh CCCD.
 * Phía máy chủ do supabase/migration-2026-12-17-dang-ky-thanh-vien.sql bảo vệ
 * (ảnh CCCD chỉ đọc được khi Admin đã mở khóa bằng mật khẩu cấp 2).
 */

export type RegistrationStatus = 'pending' | 'approved' | 'rejected';

export interface Registration {
  user_id: string;
  full_name: string;
  phone: string;
  email: string;
  relation: string;
  card_paths: string[];
  status: RegistrationStatus;
  note: string;
  created_at: string;
  decided_at: string | null;
  consent_at: string | null;
}

export interface PinStatus {
  has_pin: boolean;
  /** Thời điểm hết hạn mở khóa (null = đang khóa). */
  unlocked_until: string | null;
  /** Đang bị khóa do nhập sai nhiều lần tới thời điểm này. */
  locked_until: string | null;
}

function client() {
  if (!supabase) throw new Error('Chưa kết nối máy chủ (Supabase).');
  return supabase;
}

function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('already registered') || m.includes('already been registered'))
    return 'Email này đã đăng ký rồi. Hãy quay lại và chọn "Đăng nhập bằng tài khoản riêng".';
  if (m.includes('password') && (m.includes('weak') || m.includes('least') || m.includes('short')))
    return 'Mật khẩu quá yếu hoặc quá ngắn (tối thiểu 8 ký tự).';
  if (m.includes('rate limit') || m.includes('too many'))
    return 'Thao tác quá nhiều lần, vui lòng thử lại sau ít phút.';
  if (m.includes('invalid') && m.includes('email')) return 'Email không hợp lệ.';
  if (m.includes('signups not allowed') || m.includes('signup is disabled'))
    return 'Máy chủ đang tắt chức năng đăng ký. Hãy báo trưởng họ.';
  return message;
}

/** Tạo tài khoản. hasSession=false nghĩa là máy chủ còn bắt xác nhận email. */
export async function signUpAccount(
  email: string,
  password: string,
  fullName: string,
): Promise<{ userId: string; hasSession: boolean }> {
  const sb = client();
  const { data, error } = await sb.auth.signUp({
    email: email.trim(),
    password,
    options: { data: { full_name: fullName.trim() } },
  });
  if (error) throw new Error(friendlyAuthError(error.message));
  if (!data.user) throw new Error('Không tạo được tài khoản, vui lòng thử lại.');
  // Email đã có sẵn: Supabase không báo lỗi mà trả user không có identities.
  if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error('Email này đã đăng ký rồi. Hãy quay lại và chọn "Đăng nhập bằng tài khoản riêng".');
  }
  return { userId: data.user.id, hasSession: Boolean(data.session) };
}

export interface RegistrationInput {
  fullName: string;
  phone: string;
  relation: string;
}

export type ProofKind = 'cccd' | 'giay-to';

/** Nhãn ảnh theo tên file (hồ sơ cũ đặt tên the-1 / the-2). */
export function proofLabel(path: string): string {
  const name = path.split('/').pop() ?? '';
  if (name.startsWith('giay-to') || name.startsWith('the-2')) return 'Giấy tờ chứng minh là người họ Phạm';
  return 'CCCD';
}

/** Tải ảnh CCCD và giấy tờ chứng minh họ Phạm (đã nén) vào kyc/<uid>/ rồi lưu hồ sơ chờ duyệt. */
export async function submitRegistration(
  userId: string,
  input: RegistrationInput,
  files: { kind: ProofKind; file: File }[],
): Promise<void> {
  const sb = client();
  const paths: string[] = [];
  for (const { kind, file } of files) {
    const blob = await compressImage(file, 1800, 0.85);
    const path = `kyc/${userId}/${kind}-${Date.now()}.jpg`;
    const { error } = await sb.storage
      .from(MEDIA_BUCKET)
      .upload(path, blob, { contentType: 'image/jpeg', upsert: false });
    if (error) throw new Error(`Không tải được ảnh CCCD: ${error.message}`);
    paths.push(path);
  }
  const existing = await getMyRegistration();
  const row = {
    full_name: input.fullName.trim(),
    phone: input.phone.trim(),
    relation: input.relation.trim(),
    card_paths: paths,
    consent_at: new Date().toISOString(),
  };
  const res = existing
    ? await sb.from('member_registrations').update(row).eq('user_id', userId)
    : await sb.from('member_registrations').insert({ user_id: userId, ...row });
  if (res.error) throw new Error(`Không lưu được hồ sơ đăng ký: ${res.error.message}`);
}

export async function getMyRegistration(): Promise<Registration | null> {
  const sb = client();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) return null;
  const { data, error } = await sb
    .from('member_registrations')
    .select('*')
    .eq('user_id', u.user.id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Registration | null) ?? null;
}

// ---------------------------------------------------------------- Admin

export async function listRegistrations(): Promise<Registration[]> {
  const { data, error } = await client()
    .from('member_registrations')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Registration[];
}

export async function decideRegistration(userId: string, approve: boolean, note: string): Promise<void> {
  const { error } = await client().rpc('admin_decide_registration', {
    p_user_id: userId,
    p_approve: approve,
    p_note: note,
  });
  if (error) throw new Error(error.message);
}

export async function revokeRegistration(userId: string, note: string): Promise<void> {
  const { error } = await client().rpc('admin_revoke_registration', { p_user_id: userId, p_note: note });
  if (error) throw new Error(error.message);
}

export async function getPinStatus(): Promise<PinStatus> {
  const { data, error } = await client().rpc('cccd_pin_status');
  if (error) throw new Error(notMigrated(error.message));
  return data as PinStatus;
}

interface PinResult {
  ok: boolean;
  message?: string;
  unlocked_until?: string;
}

export async function setCccdPin(oldPin: string, newPin: string): Promise<PinResult> {
  const { data, error } = await client().rpc('admin_set_cccd_pin', { p_old: oldPin, p_new: newPin });
  if (error) throw new Error(notMigrated(error.message));
  return data as PinResult;
}

export async function unlockCccd(pin: string): Promise<PinResult> {
  const { data, error } = await client().rpc('admin_unlock_cccd', { p_pin: pin });
  if (error) throw new Error(notMigrated(error.message));
  return data as PinResult;
}

export async function lockCccd(): Promise<void> {
  const { error } = await client().rpc('admin_lock_cccd');
  if (error) throw new Error(error.message);
}

/** Link ký hạn 2 phút cho từng ảnh (chỉ lấy được khi đã mở khóa mật khẩu cấp 2). */
export async function getCardUrls(paths: string[]): Promise<{ path: string; url: string }[]> {
  if (paths.length === 0) return [];
  const { data, error } = await client().storage.from(MEDIA_BUCKET).createSignedUrls(paths, 120);
  if (error) throw new Error(error.message);
  const items = (data ?? [])
    .filter((d) => d.signedUrl)
    .map((d) => ({ path: d.path ?? '', url: d.signedUrl ?? '' }));
  if (items.length === 0) throw new Error('Chưa mở khóa hoặc ảnh không còn trong kho.');
  return items;
}

/** Xóa ảnh CCCD khỏi kho và xóa đường dẫn trong hồ sơ (cần đang mở khóa). */
export async function deleteCardImages(userId: string, paths: string[]): Promise<void> {
  const sb = client();
  if (paths.length > 0) {
    const { data, error } = await sb.storage.from(MEDIA_BUCKET).remove(paths);
    if (error) throw new Error(error.message);
    if ((data ?? []).length < paths.length) {
      throw new Error('Chưa xóa được hết ảnh (có thể đã hết thời gian mở khóa). Hãy nhập lại mật khẩu cấp 2.');
    }
  }
  const { error: e2 } = await sb.from('member_registrations').update({ card_paths: [] }).eq('user_id', userId);
  if (e2) throw new Error(e2.message);
}

function notMigrated(msg: string): string {
  return /function .* does not exist|could not find the function|schema cache/i.test(msg)
    ? 'Chưa chạy file SQL mới (migration-2026-12-17-dang-ky-thanh-vien.sql) trong Supabase.'
    : msg;
}
