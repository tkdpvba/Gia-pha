import { useCallback, useEffect, useState } from 'react';
import { PasswordInput } from './PasswordInput';
import {
  PinStatus,
  Registration,
  decideRegistration,
  deleteCardImages,
  getCardUrls,
  proofLabel,
  getPinStatus,
  listRegistrations,
  lockCccd,
  revokeRegistration,
  setCccdPin,
  unlockCccd,
} from '../lib/registration';

const STATUS_LABEL: Record<Registration['status'], { text: string; cls: string }> = {
  pending: { text: 'Chờ duyệt', cls: 'bg-amber-100 text-amber-900' },
  approved: { text: 'Đã duyệt', cls: 'bg-emerald-100 text-emerald-900' },
  rejected: { text: 'Từ chối / thu hồi', cls: 'bg-red-100 text-red-900' },
};

const inputCls = 'w-full px-3 py-2 border border-stone-300 rounded-lg text-sm bg-white';
const btn = 'px-3 py-1.5 rounded-lg font-bold text-xs cursor-pointer disabled:opacity-50';

function fmtDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.toLocaleDateString('vi-VN')} ${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`;
}

export function RegistrationsPanel() {
  const [regs, setRegs] = useState<Registration[]>([]);
  const [pin, setPin] = useState<PinStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busyId, setBusyId] = useState('');
  // Hộp nhập mật khẩu cấp 2 để mở ảnh của hồ sơ nào.
  const [unlockFor, setUnlockFor] = useState<Registration | null>(null);
  const [viewer, setViewer] = useState<{ reg: Registration; urls: { path: string; url: string }[] } | null>(null);
  const [rejectFor, setRejectFor] = useState<string>('');
  const [rejectNote, setRejectNote] = useState('');

  const unlocked = Boolean(pin?.unlocked_until && new Date(pin.unlocked_until).getTime() > Date.now());

  const reload = useCallback(async () => {
    try {
      setErr('');
      const [r, p] = await Promise.all([listRegistrations(), getPinStatus().catch((e: Error) => { setErr(e.message); return null; })]);
      setRegs(r);
      setPin(p);
    } catch (e) {
      setErr(
        e instanceof Error && /member_registrations|schema cache|does not exist/i.test(e.message)
          ? 'Chưa chạy file SQL mới (migration-2026-12-17-dang-ky-thanh-vien.sql) trong Supabase.'
          : e instanceof Error ? e.message : 'Không tải được danh sách đăng ký.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  // Hết hạn mở khóa thì tự đóng ảnh đang xem.
  useEffect(() => {
    const t = setInterval(() => {
      setPin((p) => {
        if (p?.unlocked_until && new Date(p.unlocked_until).getTime() <= Date.now()) {
          setViewer(null);
          return { ...p, unlocked_until: null };
        }
        return p;
      });
    }, 10_000);
    return () => clearInterval(t);
  }, []);

  const openImages = async (reg: Registration) => {
    setErr('');
    setBusyId(reg.user_id);
    try {
      const urls = await getCardUrls(reg.card_paths);
      setViewer({ reg, urls });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Không mở được ảnh.');
      await reload();
    } finally {
      setBusyId('');
    }
  };

  const act = async (id: string, fn: () => Promise<void>, okMsg: string) => {
    setBusyId(id);
    setErr('');
    setMsg('');
    try {
      await fn();
      setMsg(okMsg);
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Có lỗi xảy ra.');
    } finally {
      setBusyId('');
    }
  };

  const sorted = [...regs].sort(
    (a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || b.created_at.localeCompare(a.created_at),
  );

  return (
    <div className="max-w-2xl mx-auto space-y-4 text-sm">
      <PinCard pin={pin} onChanged={reload} onViewerClose={() => setViewer(null)} />

      {err && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 font-semibold">{err}</div>}
      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold">{msg}</div>}

      <div className="font-bold text-red-900 text-base">
        👤 Hồ sơ đăng ký thành viên ({regs.filter((r) => r.status === 'pending').length} chờ duyệt)
      </div>

      {loading && <div className="text-stone-500">Đang tải…</div>}
      {!loading && sorted.length === 0 && (
        <div className="p-4 bg-white border border-stone-200 rounded-xl text-stone-500">Chưa có ai đăng ký.</div>
      )}

      {sorted.map((r) => {
        const st = STATUS_LABEL[r.status];
        const busy = busyId === r.user_id;
        return (
          <div key={r.user_id} className="bg-white border border-stone-200 rounded-xl p-4 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-extrabold text-stone-900 text-base">{r.full_name || '(chưa có tên)'}</span>
              <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${st.cls}`}>{st.text}</span>
            </div>
            <div className="text-stone-700 space-y-0.5">
              <div>✉️ {r.email || '—'}</div>
              <div>📞 {r.phone || '—'}</div>
              <div>👨‍👩‍👧 {r.relation || '—'}</div>
              <div className="text-xs text-stone-500">Gửi lúc {fmtDate(r.created_at)}{r.decided_at ? ` • Xử lý lúc ${fmtDate(r.decided_at)}` : ''}</div>
              {r.status === 'rejected' && r.note && <div className="text-xs text-red-800">Ghi chú: {r.note}</div>}
              {!r.consent_at && <div className="text-xs text-amber-800">Chưa ghi nhận đồng ý thu thập ảnh giấy tờ.</div>}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              {r.card_paths.length > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  className={`${btn} bg-stone-800 hover:bg-stone-900 text-white`}
                  onClick={() => (unlocked ? void openImages(r) : setUnlockFor(r))}
                >
                  🔒 Xem giấy tờ xác minh ({r.card_paths.length})
                </button>
              ) : (
                <span className="text-xs text-stone-500 self-center">Không có giấy tờ trong kho</span>
              )}
              {r.status === 'pending' && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    className={`${btn} bg-emerald-700 hover:bg-emerald-800 text-white`}
                    onClick={() => void act(r.user_id, () => decideRegistration(r.user_id, true, ''), `Đã duyệt ${r.full_name}. Báo họ bấm “Kiểm tra lại” để vào xem gia phả.`)}
                  >
                    ✅ Duyệt
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className={`${btn} bg-red-100 hover:bg-red-200 text-red-900`}
                    onClick={() => { setRejectFor(rejectFor === r.user_id ? '' : r.user_id); setRejectNote(''); }}
                  >
                    ✖ Từ chối
                  </button>
                </>
              )}
              {r.status === 'approved' && (
                <button
                  type="button"
                  disabled={busy}
                  className={`${btn} bg-red-100 hover:bg-red-200 text-red-900`}
                  onClick={() => {
                    if (window.confirm(`Thu hồi quyền của ${r.full_name}? Người này sẽ không vào xem gia phả được nữa.`)) {
                      void act(r.user_id, () => revokeRegistration(r.user_id, ''), `Đã thu hồi quyền của ${r.full_name}.`);
                    }
                  }}
                >
                  Thu hồi quyền
                </button>
              )}
            </div>

            {rejectFor === r.user_id && (
              <div className="flex gap-2 items-center">
                <input className={inputCls} placeholder="Lý do từ chối (người đăng ký sẽ thấy)" value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} />
                <button
                  type="button"
                  disabled={busy}
                  className={`${btn} bg-red-800 hover:bg-red-900 text-white shrink-0`}
                  onClick={() => void act(r.user_id, async () => { await decideRegistration(r.user_id, false, rejectNote.trim()); setRejectFor(''); }, `Đã từ chối hồ sơ ${r.full_name}.`)}
                >
                  Xác nhận
                </button>
              </div>
            )}
          </div>
        );
      })}

      {unlockFor && (
        <UnlockDialog
          onCancel={() => setUnlockFor(null)}
          onUnlocked={async () => {
            const reg = unlockFor;
            setUnlockFor(null);
            await reload();
            await openImages(reg);
          }}
        />
      )}

      {viewer && (
        <div className="fixed inset-0 z-[80] bg-black/80 flex flex-col items-center p-3 overflow-y-auto" role="dialog" aria-modal="true">
          <div className="w-full max-w-3xl bg-white rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-extrabold text-base text-stone-900">Giấy tờ xác minh — {viewer.reg.full_name}</div>
                <div className="text-xs text-stone-500">
                  Tự khóa lúc {pin?.unlocked_until ? new Date(pin.unlocked_until).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '—'}. Đối chiếu họ tên với hồ sơ đăng ký.
                </div>
              </div>
              <button type="button" className={`${btn} bg-stone-200 hover:bg-stone-300 text-stone-800`} onClick={() => setViewer(null)}>Đóng</button>
            </div>
            <div className="text-xs bg-stone-50 border border-stone-200 rounded-lg p-2">
              Họ tên đăng ký: <b>{viewer.reg.full_name}</b> • SĐT: <b>{viewer.reg.phone}</b>
            </div>
            <div className="grid gap-3">
              {viewer.urls.map((u) => (
                <div key={u.path} className="space-y-1">
                  <div className="text-xs font-bold text-stone-700">{proofLabel(u.path)}</div>
                  <img src={u.url} alt={proofLabel(u.path)} className="w-full rounded-lg border border-stone-300" />
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={`${btn} bg-stone-800 hover:bg-stone-900 text-white`}
                onClick={async () => { await lockCccd().catch(() => undefined); setViewer(null); await reload(); }}
              >
                Khóa lại ngay
              </button>
              <button
                type="button"
                className={`${btn} bg-red-100 hover:bg-red-200 text-red-900`}
                onClick={() => {
                  if (!window.confirm('Xóa vĩnh viễn ảnh giấy tờ của người này khỏi kho? Không thể khôi phục.')) return;
                  const reg = viewer.reg;
                  void act(reg.user_id, async () => { await deleteCardImages(reg.user_id, reg.card_paths); setViewer(null); }, 'Đã xóa ảnh giấy tờ khỏi kho.');
                }}
              >
                Xóa ảnh
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function UnlockDialog({ onCancel, onUnlocked }: { onCancel: () => void; onUnlocked: () => void | Promise<void> }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <div className="fixed inset-0 z-[85] bg-black/60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <form
        className="w-full max-w-sm bg-white rounded-xl p-5 space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setErr('');
          try {
            const r = await unlockCccd(pw);
            if (r.ok) await onUnlocked();
            else setErr(r.message ?? 'Sai mật khẩu cấp 2.');
          } catch (e2) {
            setErr(e2 instanceof Error ? e2.message : 'Không mở khóa được.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="font-extrabold text-base text-red-900">🔒 Nhập mật khẩu cấp 2</div>
        <p className="text-xs text-stone-600">Ảnh giấy tờ là thông tin nhạy cảm. Mở khóa có hiệu lực 10 phút.</p>
        <PasswordInput value={pw} onChange={setPw} placeholder="Mật khẩu cấp 2" autoFocus />
        {err && <div className="text-red-700 font-semibold text-sm">{err}</div>}
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} className={`${btn} flex-1 py-2 bg-stone-200 text-stone-800`}>Hủy</button>
          <button type="submit" disabled={busy || !pw} className={`${btn} flex-1 py-2 bg-red-800 hover:bg-red-900 text-white`}>
            {busy ? 'Đang kiểm tra…' : 'Mở khóa'}
          </button>
        </div>
      </form>
    </div>
  );
}

function PinCard({ pin, onChanged, onViewerClose }: { pin: PinStatus | null; onChanged: () => void | Promise<void>; onViewerClose: () => void }) {
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [again, setAgain] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  if (!pin) return null;
  const unlockedUntil = pin.unlocked_until && new Date(pin.unlocked_until).getTime() > Date.now() ? new Date(pin.unlocked_until) : null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    if (newPin.length < 6) return setMsg('Mật khẩu cấp 2 tối thiểu 6 ký tự.');
    if (newPin !== again) return setMsg('Hai ô mật khẩu mới chưa giống nhau.');
    setBusy(true);
    try {
      const r = await setCccdPin(oldPin, newPin);
      if (r.ok) {
        setMsg('✅ Đã lưu mật khẩu cấp 2.');
        setOldPin(''); setNewPin(''); setAgain(''); setOpen(false);
        onViewerClose();
        await onChanged();
      } else setMsg(`❌ ${r.message ?? 'Không lưu được.'}`);
    } catch (e2) {
      setMsg(`❌ ${e2 instanceof Error ? e2.message : 'Có lỗi.'}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-stone-200 rounded-xl p-4 space-y-2">
      <div className="font-bold text-red-900 text-base">🔐 Mật khẩu cấp 2 (xem giấy tờ xác minh)</div>
      {!pin.has_pin && (
        <p className="text-stone-600">
          Chưa có. Hãy tạo mật khẩu cấp 2 <b>khác</b> mật khẩu Admin: không có nó thì kể cả Admin cũng không xem được ảnh giấy tờ.
        </p>
      )}
      {pin.has_pin && (
        <div className="text-stone-700">
          {unlockedUntil ? (
            <>🔓 Đang mở khóa đến <b>{unlockedUntil.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</b>.{' '}
              <button type="button" className="underline text-red-800 font-semibold cursor-pointer" onClick={async () => { await lockCccd(); onViewerClose(); await onChanged(); }}>Khóa lại</button></>
          ) : (
            <>🔒 Đang khóa. Bấm “Xem giấy tờ xác minh” ở hồ sơ để nhập mật khẩu cấp 2.</>
          )}
          {pin.locked_until && <div className="text-red-700 font-semibold">Đang bị khóa tạm do nhập sai nhiều lần.</div>}
        </div>
      )}

      {(open || !pin.has_pin) ? (
        <form onSubmit={save} className="space-y-2">
          {pin.has_pin && <PasswordInput value={oldPin} onChange={setOldPin} placeholder="Mật khẩu cấp 2 hiện tại" className="py-2" />}
          <PasswordInput value={newPin} onChange={setNewPin} placeholder="Mật khẩu cấp 2 mới (tối thiểu 6 ký tự)" className="py-2" />
          <PasswordInput value={again} onChange={setAgain} placeholder="Nhập lại mật khẩu cấp 2 mới" className="py-2" />
          <p className="text-[11px] text-stone-500">Đừng gửi mật khẩu này vào nhóm chat. Quên thì phải đặt lại bằng SQL (xem hướng dẫn).</p>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={`${btn} bg-red-800 hover:bg-red-900 text-white py-2`}>{busy ? 'Đang lưu…' : pin.has_pin ? 'Đổi mật khẩu cấp 2' : 'Tạo mật khẩu cấp 2'}</button>
            {pin.has_pin && <button type="button" onClick={() => setOpen(false)} className={`${btn} bg-stone-200 text-stone-800 py-2`}>Hủy</button>}
          </div>
        </form>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="underline text-red-800 font-semibold text-xs cursor-pointer">Đổi mật khẩu cấp 2</button>
      )}
      {msg && <div className="font-semibold text-stone-800">{msg}</div>}
    </div>
  );
}
