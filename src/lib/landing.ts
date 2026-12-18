import { supabase } from './supabase';
import { solarToLunar, upcomingAnniversaries, type LunarDate } from '../utils/lunar';

/** Thông tin công khai cho trang chào (khách chưa đăng nhập). */
export interface LandingInfo {
  tenHo: string;
  cauDoiTrai: string;
  cauDoiPhai: string;
  total: number;
  living: number;
  generations: number;
  gio: LandingGio[];
}

export interface LandingGio {
  name: string;
  lunarText: string;
  solarDate: Date;
  daysLeft: number;
  doi: number;
}

const WINDOW_DAYS = 45;

const CAN = ['Canh', 'Tân', 'Nhâm', 'Quý', 'Giáp', 'Ất', 'Bính', 'Đinh', 'Mậu', 'Kỷ'];
const CHI = ['Thân', 'Dậu', 'Tuất', 'Hợi', 'Tý', 'Sửu', 'Dần', 'Mão', 'Thìn', 'Tỵ', 'Ngọ', 'Mùi'];

/** Tên năm âm: 2026 → "Bính Ngọ". */
export function canChiYear(lunarYear: number): string {
  return `${CAN[lunarYear % 10]} ${CHI[lunarYear % 12]}`;
}

/** "Mùng 10 tháng 11" / "Ngày 21 tháng Chạp" … (nhuận thì thêm "nhuận"). */
export function lunarDayText(l: LunarDate): string {
  const day = l.day <= 10 ? `Mùng ${l.day}` : `Ngày ${l.day}`;
  return `${day} tháng ${l.month}${l.leap ? ' nhuận' : ''}`;
}

/**
 * Danh sách ngày âm "D/M" của ~6 tuần tới (hôm nay trước). Tháng thiếu (29 ngày)
 * thì thêm "30/M" ngay sau "29/M" vì giỗ ngày 30 được dời về ngày cuối tháng.
 */
export function lunarKeysForWindow(today: Date, days = WINDOW_DAYS): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  const push = (k: string) => {
    if (!seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
  };
  for (let i = 0; i <= days; i += 1) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    const l = solarToLunar(d.getDate(), d.getMonth() + 1, d.getFullYear());
    push(`${l.day}/${l.month}`);
    if (l.day === 29) {
      const n = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
      const ln = solarToLunar(n.getDate(), n.getMonth() + 1, n.getFullYear());
      if (ln.day === 1) push(`30/${l.month}`);
    }
  }
  return keys;
}

const CACHE_KEY = 'gia_pha_landing_texts_v1';

/** Tên họ + câu đối lần trước (lưu trên máy) để lần mở sau hiện ngay, không nháy chữ mặc định. */
export function readCachedTexts(): Pick<LandingInfo, 'tenHo' | 'cauDoiTrai' | 'cauDoiPhai'> | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === 'string' ? v : '');
    return { tenHo: s(o.tenHo), cauDoiTrai: s(o.cauDoiTrai), cauDoiPhai: s(o.cauDoiPhai) };
  } catch {
    return null;
  }
}

function writeCachedTexts(t: Pick<LandingInfo, 'tenHo' | 'cauDoiTrai' | 'cauDoiPhai'>) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(t));
  } catch {
    /* bỏ qua */
  }
}

/** Gọi hàm công khai trên máy chủ. Lỗi/chưa cài hàm → null (trang chào vẫn hiện, chỉ thiếu số liệu). */
export async function fetchLandingInfo(today: Date = new Date()): Promise<LandingInfo | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.rpc('public_landing_info', {
      p_gio: lunarKeysForWindow(today),
    });
    if (error || !data || typeof data !== 'object') return null;
    const d = data as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const rows = Array.isArray(d.gio)
      ? (d.gio as { ho_ten?: unknown; ngay_gio_am?: unknown; doi?: unknown }[])
          .map((r) => ({ ho_ten: str(r.ho_ten), ngay_gio_am: str(r.ngay_gio_am), doi: num(r.doi) }))
          .filter((r) => r.ho_ten)
      : [];
    const gio = upcomingAnniversaries(rows, WINDOW_DAYS, today)
      .map((a) => ({
        name: a.member.ho_ten,
        lunarText: a.lunarText,
        solarDate: a.solarDate,
        daysLeft: a.daysLeft,
        doi: a.member.doi,
      }))
      .slice(0, 5);
    const texts = { tenHo: str(d.ten_ho), cauDoiTrai: str(d.cau_doi_trai), cauDoiPhai: str(d.cau_doi_phai) };
    writeCachedTexts(texts);
    return {
      ...texts,
      total: num(d.total),
      living: num(d.living),
      generations: num(d.generations),
      gio,
    };
  } catch {
    return null;
  }
}
