import { useEffect, useMemo, useState } from 'react';
import {
  LandingInfo,
  canChiYear,
  fetchLandingInfo,
  lunarDayText,
  readCachedTexts,
} from '../lib/landing';
import { solarToLunar } from '../utils/lunar';

interface Props {
  onLogin: () => void;
  onRegister: () => void;
}

const fmt = (n: number) => n.toLocaleString('vi-VN');

function daysPill(n: number): string {
  if (n <= 0) return 'Hôm nay';
  if (n === 1) return 'Ngày mai';
  return `${n} ngày nữa`;
}

/** Màn hình chào cho khách chưa đăng nhập: số liệu tổng, lịch hôm nay, giỗ sắp tới. */
export function LandingPage({ onLogin, onRegister }: Props) {
  const today = useMemo(() => new Date(), []);
  // undefined = đang tải, null = không lấy được (chưa cài hàm máy chủ / mất mạng)
  const [info, setInfo] = useState<LandingInfo | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    void fetchLandingInfo(today).then((r) => {
      if (alive) setInfo(r);
    });
    return () => {
      alive = false;
    };
  }, [today]);

  const lunar = useMemo(
    () => solarToLunar(today.getDate(), today.getMonth() + 1, today.getFullYear()),
    [today],
  );
  const cached = useMemo(() => readCachedTexts(), []);
  const texts = info ?? cached;
  const tenHoRaw = texts?.tenHo ?? '';
  const tenHo = tenHoRaw ? tenHoRaw.toLocaleUpperCase('vi-VN') : '';
  const initial = (tenHo || 'G').charAt(0);
  const weekday = today.toLocaleDateString('vi-VN', { weekday: 'long' });
  const livingPct = info && info.total > 0 ? Math.round((info.living / info.total) * 100) : 0;

  return (
    <div
      className="min-h-dvh w-screen overflow-y-auto text-stone-900 bg-[#f7ead0]"
      style={{
        backgroundImage: 'linear-gradient(rgba(247,234,208,.78), rgba(247,234,208,.78)), url(/images/ui-background-pattern.webp)',
        backgroundSize: 'auto, 420px',
      }}
    >
      {/* Thanh trên cùng */}
      <header className="sticky top-0 z-20 bg-red-950/95 backdrop-blur border-b border-amber-400/50 text-amber-50">
        <div className="max-w-5xl mx-auto px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-full border border-amber-300/70 bg-amber-400/10 flex items-center justify-center font-serif font-extrabold text-amber-300 text-lg shrink-0">
              {initial}
            </span>
            <span className="font-bold text-sm sm:text-base tracking-wide text-amber-100 truncate">
              {tenHo ? `Gia phả họ ${tenHoRaw}` : 'Gia phả dòng tộc'}
            </span>
          </div>
          <button
            type="button"
            onClick={onLogin}
            className="shrink-0 px-4 py-2 rounded-full bg-amber-300 hover:bg-amber-200 text-red-950 font-extrabold text-sm cursor-pointer transition"
          >
            Đăng nhập
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 pb-12">
        {/* Hero: tên họ ở giữa, hai vế câu đối hai bên */}
        <section className="landing-fade relative mt-5 rounded-3xl overflow-hidden border-2 border-amber-500/60 shadow-xl bg-gradient-to-b from-red-950 via-red-900 to-red-800 text-amber-50 px-5 pt-8 pb-14 sm:px-10">
          <div
            aria-hidden
            className="absolute inset-0 opacity-[.12] pointer-events-none"
            style={{ backgroundImage: 'url(/images/ui-background-pattern.webp)', backgroundSize: '320px', mixBlendMode: 'screen' }}
          />
          <div className="relative grid md:grid-cols-[1fr_auto_1fr] items-center gap-5 md:gap-8">
            <p className="hidden md:block text-right font-serif text-lg lg:text-xl leading-snug text-amber-200/95">
              {texts?.cauDoiTrai || 'Cội nguồn gìn giữ'}
            </p>

            <div className="text-center">
              <div className="text-[11px] sm:text-xs tracking-[.5em] text-amber-300/90 font-bold pl-[.5em]">
                GIA PHẢ DÒNG TỘC
              </div>
              <div className="mt-1 flex items-center justify-center gap-3">
                <span aria-hidden className="h-px w-8 sm:w-14 bg-gradient-to-r from-transparent to-amber-300/80" />
                <h1 className="font-serif font-black text-amber-300 leading-none text-5xl sm:text-6xl drop-shadow">
                  {tenHo ? `Họ ${tenHoRaw}` : 'Gia phả'}
                </h1>
                <span aria-hidden className="h-px w-8 sm:w-14 bg-gradient-to-l from-transparent to-amber-300/80" />
              </div>
              <div className="mt-3 text-xs sm:text-sm text-amber-100/80">Nơi gìn giữ cội nguồn các thế hệ</div>
            </div>

            <p className="hidden md:block text-left font-serif text-lg lg:text-xl leading-snug text-amber-200/95">
              {texts?.cauDoiPhai || 'Con cháu nối truyền'}
            </p>

            {/* Điện thoại: hai vế xếp dưới tên họ, kiểu hai băng đối nhau */}
            {(texts?.cauDoiTrai || texts?.cauDoiPhai) && (
              <div className="md:hidden space-y-2">
                {[texts?.cauDoiTrai, texts?.cauDoiPhai].filter(Boolean).map((t, i) => (
                  <p
                    key={i}
                    className="text-center font-serif text-[15px] leading-snug text-amber-100 border-y border-amber-300/40 py-2 px-2"
                  >
                    {t}
                  </p>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Dải số liệu, gối lên mép dưới hero */}
        {info !== null && (
          <section className="landing-fade -mt-9 mx-3 sm:mx-10 relative bg-[#fffaf0] border border-amber-700/30 rounded-2xl shadow-lg px-3 py-4 sm:px-6">
            {info === undefined ? (
              <div className="h-[84px] animate-pulse rounded-xl bg-amber-100/70" />
            ) : (
              <>
                <dl className="grid grid-cols-3 divide-x divide-amber-800/20 text-center">
                  {[
                    ['Thành viên', fmt(info.total)],
                    ['Số đời', fmt(info.generations)],
                    ['Còn sống', fmt(info.living)],
                  ].map(([label, value]) => (
                    <div key={label} className="px-1">
                      <dd className="font-serif font-black text-red-900 text-3xl sm:text-4xl leading-none">{value}</dd>
                      <dt className="mt-1.5 text-[11px] sm:text-xs tracking-wider font-bold uppercase text-stone-500">{label}</dt>
                    </div>
                  ))}
                </dl>
                {info.total > 0 && (
                  <div className="mt-3.5 px-1">
                    <div className="h-1.5 rounded-full bg-stone-200 overflow-hidden" title={`${livingPct}% còn sống`}>
                      <div className="h-full rounded-full bg-gradient-to-r from-amber-500 to-red-700" style={{ width: `${livingPct}%` }} />
                    </div>
                    <div className="mt-1 flex justify-between text-[11px] text-stone-500">
                      <span>{livingPct}% còn sống</span>
                      <span>{100 - livingPct}% đã khuất</span>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* Lịch hôm nay + giỗ sắp tới */}
        <div className={`landing-fade grid gap-4 md:grid-cols-5 mt-5`}>
          {/* Tờ lịch */}
          <section className={`${info === null ? 'md:col-span-5' : 'md:col-span-2'} flex flex-col rounded-2xl overflow-hidden border border-amber-700/30 shadow bg-[#fffaf0]`}>
            <div className="bg-red-900 text-amber-100 px-4 py-2 flex items-center justify-between text-sm font-bold">
              <span className="capitalize">{weekday}</span>
              <span>Tháng {today.getMonth() + 1} · {today.getFullYear()}</span>
            </div>
            <div className="px-4 py-4 flex-1 flex items-center justify-center gap-4">
              <div className="font-serif font-black text-red-900 text-7xl leading-none w-24 text-center">
                {today.getDate()}
              </div>
              <div className="min-w-0 border-l border-amber-800/25 pl-4">
                <div className="text-[11px] tracking-wider font-bold uppercase text-stone-500">Âm lịch</div>
                <div className="font-bold text-stone-900 text-base leading-snug">{lunarDayText(lunar)}</div>
                <div className="text-sm text-stone-600">Năm {canChiYear(lunar.year)}</div>
              </div>
            </div>
          </section>

          {/* Giỗ sắp tới */}
          {info !== null && (
            <section className="md:col-span-3 rounded-2xl border border-amber-700/30 shadow bg-[#fffaf0] px-4 py-4">
              <h2 className="font-serif font-bold text-red-900 text-xl">Giỗ sắp tới</h2>
              {info === undefined ? (
                <div className="mt-3 space-y-2">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-12 animate-pulse rounded-xl bg-amber-100/70" />
                  ))}
                </div>
              ) : info.gio.length === 0 ? (
                <p className="mt-3 text-sm text-stone-600">Chưa có ngày giỗ nào trong 6 tuần tới.</p>
              ) : (
                <ol className="mt-3 relative">
                  <span aria-hidden className="absolute left-[27px] top-3 bottom-3 w-px bg-amber-800/25" />
                  {info.gio.map((g, i) => (
                    <li key={`${g.name}-${i}`} className="relative flex items-center gap-3 py-2">
                      <div
                        className={`relative z-10 w-14 shrink-0 rounded-xl text-center py-1 border ${
                          g.daysLeft <= 3
                            ? 'bg-red-900 text-amber-100 border-red-900'
                            : 'bg-white text-red-900 border-amber-700/40'
                        }`}
                      >
                        <div className="font-serif font-black text-xl leading-none">{g.solarDate.getDate()}</div>
                        <div className="text-[10px] font-bold uppercase tracking-wide opacity-80">
                          Th{g.solarDate.getMonth() + 1}
                        </div>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-stone-900 text-[15px] leading-snug break-words">Giỗ {g.name}</div>
                        <div className="text-xs text-stone-500">
                          {g.lunarText} âm lịch{g.doi ? ` · đời ${g.doi}` : ''}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-xs font-bold px-2.5 py-1 rounded-full ${
                          g.daysLeft <= 3 ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {daysPill(g.daysLeft)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </div>

        {/* Lời mời vào xem */}
        <section className="landing-fade mt-5 rounded-2xl border-2 border-dashed border-amber-700/45 bg-white/60 px-5 py-6 text-center">
          <h2 className="font-serif font-bold text-red-900 text-xl">Xem phả đồ dòng họ</h2>
          <p className="mt-1.5 text-sm text-stone-600 leading-relaxed max-w-md mx-auto">
            Cây gia phả, ảnh và thông tin từng người chỉ dành cho người trong họ. Hãy đăng nhập, hoặc đăng ký để trưởng họ xác minh và duyệt.
          </p>
          <div className="mt-4 flex flex-col sm:flex-row gap-2.5 justify-center">
            <button
              type="button"
              onClick={onLogin}
              className="px-6 py-3 rounded-xl bg-red-800 hover:bg-red-900 text-white font-extrabold tracking-wide shadow cursor-pointer transition"
            >
              ĐĂNG NHẬP
            </button>
            <button
              type="button"
              onClick={onRegister}
              className="px-6 py-3 rounded-xl border-2 border-red-800 text-red-800 hover:bg-red-50 font-extrabold tracking-wide cursor-pointer transition"
            >
              ĐĂNG KÝ THÀNH VIÊN
            </button>
          </div>
        </section>

        <p className="mt-6 text-center text-[11px] text-stone-500">
          Dữ liệu được bảo mật. Chỉ thành viên đã được trưởng họ duyệt mới xem được chi tiết.
        </p>
      </main>
    </div>
  );
}
