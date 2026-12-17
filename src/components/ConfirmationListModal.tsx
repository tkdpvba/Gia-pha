import { useMemo, useState } from 'react';
import { Copy, Search, Share2, ShieldCheck, X } from 'lucide-react';
import type { Member } from '../types/genealogy';
import { branchProgress, confirmerLabel, progressByGeneration, untickNote } from '../utils/confirmation';

interface Props {
  open: boolean;
  members: Member[];
  onOpenMember: (member: Member) => void;
  onClose: () => void;
}

/**
 * Lệnh 016: danh sách "Xác nhận: X / tổng" cho mọi người đã đăng nhập.
 * Lọc Đã xác nhận / Chưa xác nhận; mỗi dòng: tên, đời, người xác nhận, giờ.
 * "Chưa xác nhận" gồm mọi trạng thái khác da_xac_nhan (kể cả dữ liệu cũ
 * cho_duyet / tranh_chap).
 */
export function ConfirmationListModal({ open, members, onOpenMember, onClose }: Props) {
  const [filter, setFilter] = useState<'tien_do' | 'da' | 'chua'>('tien_do');
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const confirmed = useMemo(
    () =>
      members
        .filter((m) => m.xac_nhan === 'da_xac_nhan')
        .sort((a, b) => String(b.xac_nhan_luc ?? '').localeCompare(String(a.xac_nhan_luc ?? '')) || a.doi - b.doi),
    [members],
  );
  const notConfirmed = useMemo(
    () => members.filter((m) => m.xac_nhan !== 'da_xac_nhan').sort((a, b) => a.doi - b.doi || (a.thu_tu ?? 0) - (b.thu_tu ?? 0)),
    [members],
  );
  const progress = useMemo(() => branchProgress(members), [members]);
  const byGeneration = useMemo(() => progressByGeneration(members), [members]);
  if (!open) return null;

  const pct = (done: number, total: number) => (total > 0 ? Math.round((done / total) * 100) : 0);
  const branchLink = (headId: string) => `${window.location.origin}/xac-nhan/${encodeURIComponent(headId)}`;
  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId((cur) => (cur === key ? null : cur)), 2000);
    } catch {
      window.prompt('Copy nội dung này để gửi bà con:', text);
    }
  };
  const shareBranch = async (headId: string, headName: string) => {
    const url = branchLink(headId);
    const text = `Mời bà con kiểm tra thông tin gia phả chi ${headName}. Bấm vào link, nhập mật khẩu (xin trưởng họ) rồi bấm "Xác nhận" nếu đúng, hoặc gửi đề xuất sửa nếu sai:`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `Gia phả chi ${headName}`, text, url });
        return;
      } catch {
        // người dùng đóng bảng chia sẻ: không làm gì
        return;
      }
    }
    await copyText(`share-${headId}`, `${text} ${url}`);
  };

  const q = query.trim().toLocaleLowerCase('vi-VN');
  const list = (filter === 'chua' ? notConfirmed : confirmed).filter(
    (m) => !q || m.ho_ten.toLocaleLowerCase('vi-VN').includes(q),
  );

  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div
        className="bg-white w-full sm:max-w-2xl max-h-[92dvh] rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 bg-white flex items-center justify-between px-4 py-3 border-b border-stone-200">
          <h2 className="flex items-center gap-2 font-extrabold text-lg text-red-900">
            <ShieldCheck className="w-5 h-5 text-emerald-700" />
            Xác nhận: {confirmed.length} / {members.length}
          </h2>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="w-12 h-12 shrink-0 flex items-center justify-center rounded-xl bg-stone-100 hover:bg-stone-200 cursor-pointer"
          >
            <X className="w-7 h-7" />
          </button>
        </div>

        <div className="px-4 pt-3 space-y-2">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setFilter('tien_do')}
              className={`flex-1 px-2 py-2 rounded-xl text-base font-bold border cursor-pointer ${filter === 'tien_do' ? 'bg-red-800 text-white border-red-800' : 'bg-white text-red-900 border-red-300'}`}
            >
              Tiến độ
            </button>
            <button
              type="button"
              onClick={() => setFilter('da')}
              className={`flex-1 px-2 py-2 rounded-xl text-base font-bold border cursor-pointer ${filter === 'da' ? 'bg-emerald-700 text-white border-emerald-700' : 'bg-white text-emerald-900 border-emerald-300'}`}
            >
              Đã ({confirmed.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('chua')}
              className={`flex-1 px-2 py-2 rounded-xl text-base font-bold border cursor-pointer ${filter === 'chua' ? 'bg-stone-700 text-white border-stone-700' : 'bg-white text-stone-800 border-stone-300'}`}
            >
              Chưa ({notConfirmed.length})
            </button>
          </div>
          {filter !== 'tien_do' && (
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm tên…"
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-stone-300 bg-white text-base"
            />
          </div>
          )}
        </div>

        {filter === 'tien_do' ? (
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3">
              <div className="flex items-baseline justify-between">
                <span className="font-bold text-stone-900">Cả họ</span>
                <span className="font-extrabold text-emerald-800 text-lg">
                  {pct(confirmed.length, members.length)}%
                </span>
              </div>
              <div className="mt-1.5 h-3 rounded-full bg-white border border-emerald-200 overflow-hidden">
                <div
                  className="h-full bg-emerald-600"
                  style={{ width: `${pct(confirmed.length, members.length)}%` }}
                />
              </div>
              <div className="mt-1 text-sm text-stone-700">
                {confirmed.length} / {members.length} người đã xác nhận
              </div>
            </div>

            <div>
              <h3 className="font-bold text-stone-900 mb-1">Theo chi — gửi link cho bà con kiểm tra</h3>
              {progress.branches.length === 0 ? (
                <p className="text-sm text-stone-500">
                  Chưa chia được chi (cần có người đời 2 hoặc đời 3). Khi gia phả có thêm người, các chi sẽ hiện ở đây.
                </p>
              ) : (
                <>
                  <p className="text-xs text-stone-500 mb-2">{progress.note}</p>
                  <ul className="space-y-2">
                    {progress.branches.map((b) => {
                      const p = pct(b.confirmed, b.total);
                      return (
                        <li key={b.head.id} className="rounded-xl border border-stone-200 p-3">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-bold text-stone-900 min-w-0 truncate">
                              Chi {b.head.ho_ten} <span className="font-semibold text-stone-500">• Đời {b.head.doi}</span>
                            </span>
                            <span className="font-bold text-emerald-800 shrink-0">{p}%</span>
                          </div>
                          <div className="mt-1 h-2.5 rounded-full bg-stone-100 overflow-hidden">
                            <div className="h-full bg-emerald-600" style={{ width: `${p}%` }} />
                          </div>
                          <div className="mt-1 text-sm text-stone-600">
                            {b.confirmed} / {b.total} người đã xác nhận
                          </div>
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => copyText(b.head.id, branchLink(b.head.id))}
                              className="px-3 py-1.5 rounded-lg border border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-900 text-base font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Copy className="w-4 h-4" /> {copiedId === b.head.id ? 'Đã copy link!' : 'Copy link chi'}
                            </button>
                            <button
                              type="button"
                              onClick={() => shareBranch(b.head.id, b.head.ho_ten)}
                              className="px-3 py-1.5 rounded-lg bg-red-800 hover:bg-red-900 text-white text-base font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Share2 className="w-4 h-4" />{' '}
                              {copiedId === `share-${b.head.id}` ? 'Đã copy lời nhắn!' : 'Gửi bà con'}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {progress.ancestors.total > 0 && (
                    <p className="mt-2 text-sm text-stone-600">
                      Các cụ đời trên đầu chi: {progress.ancestors.confirmed} / {progress.ancestors.total} đã xác nhận.
                    </p>
                  )}
                </>
              )}
            </div>

            <div>
              <h3 className="font-bold text-stone-900 mb-1">Theo đời</h3>
              <ul className="space-y-1.5">
                {byGeneration.map((g) => (
                  <li key={g.doi} className="flex items-center gap-2 text-sm">
                    <span className="w-14 shrink-0 font-semibold text-stone-700">Đời {g.doi}</span>
                    <span className="flex-1 h-2.5 rounded-full bg-stone-100 overflow-hidden">
                      <span
                        className="block h-full bg-emerald-600"
                        style={{ width: `${pct(g.confirmed, g.total)}%` }}
                      />
                    </span>
                    <span className="w-16 text-right text-stone-600 shrink-0">
                      {g.confirmed}/{g.total}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <p className="text-xs text-stone-500">
              Bà con mở link phải nhập mật khẩu Thành viên (do trưởng họ giữ). Trang của link chỉ hiển thị đúng chi đó để bà con xem và xác nhận.
            </p>
          </div>
        ) : (
        <ul className="flex-1 overflow-y-auto px-4 py-3 space-y-1.5">
          {list.map((m) => {
            const who = filter === 'da' ? confirmerLabel(m) : untickNote(m);
            const time = m.xac_nhan_luc ? new Date(m.xac_nhan_luc).toLocaleString('vi-VN') : '';
            return (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => onOpenMember(m)}
                  className="w-full text-left rounded-xl border border-stone-200 hover:bg-amber-50 px-3 py-2 flex items-start gap-2.5 cursor-pointer"
                >
                  <span
                    className={`mt-0.5 inline-flex items-center justify-center w-6 h-6 rounded-full text-sm font-extrabold shrink-0 ${filter === 'da' ? 'bg-emerald-600 text-white' : 'bg-stone-200 text-stone-500'}`}
                  >
                    {filter === 'da' ? '✓' : '·'}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold text-stone-900 text-base">
                      {m.ho_ten} <span className="font-semibold text-stone-500">• Đời {m.doi}</span>
                    </span>
                    {who ? (
                      <span className="block text-sm text-stone-600">
                        {who}
                        {time ? ` — ${time}` : ''}
                      </span>
                    ) : (
                      filter === 'chua' && <span className="block text-sm text-stone-500">Chưa ai xác nhận</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
          {list.length === 0 && (
            <li className="text-center py-8 text-base text-stone-500">Không có ai trong mục này.</li>
          )}
        </ul>
        )}

      </div>
    </div>
  );
}
