import { useCallback, useEffect, useState } from 'react';
import {
  Registration,
  decideRegistration,
  deleteCardImages,
  getCardUrls,
  proofLabel,
  listRegistrations,
  revokeRegistration,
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
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busyId, setBusyId] = useState('');
  const [viewer, setViewer] = useState<{ reg: Registration; urls: { path: string; url: string }[] } | null>(null);
  const [rejectFor, setRejectFor] = useState<string>('');
  const [rejectNote, setRejectNote] = useState('');

  const reload = useCallback(async () => {
    try {
      setErr('');
      setRegs(await listRegistrations());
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
                  onClick={() => void openImages(r)}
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

      {viewer && (
        <div className="fixed inset-0 z-[80] bg-black/80 flex flex-col items-center p-3 overflow-y-auto" role="dialog" aria-modal="true">
          <div className="w-full max-w-3xl bg-white rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-extrabold text-base text-stone-900">Giấy tờ xác minh — {viewer.reg.full_name}</div>
                <div className="text-xs text-stone-500">Đối chiếu họ tên trên giấy tờ với hồ sơ đăng ký.</div>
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
