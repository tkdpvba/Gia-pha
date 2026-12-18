import { useEffect, useMemo, useRef, useState } from 'react';
import { PasswordInput } from './PasswordInput';
import { LandingPage } from './LandingPage';
import {
  Registration,
  getMyRegistration,
  signUpAccount,
  submitRegistration,
} from '../lib/registration';
import type { UserRole } from '../types/genealogy';

interface Props {
  sessionUser: { id: string; email: string } | null;
  loginWithPassword: (password: string) => Promise<UserRole | null>;
  loginWithEmail: (email: string, password: string) => Promise<{ ok: boolean; role?: UserRole; error?: string }>;
  refreshSessionRole: () => Promise<UserRole>;
  logout: () => Promise<void>;
}

const inputCls =
  'w-full px-3.5 py-2.5 border border-stone-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-red-700';
const btnCls =
  'w-full py-3 rounded-xl bg-red-800 hover:bg-red-900 disabled:opacity-50 text-white font-extrabold text-base tracking-wide shadow cursor-pointer transition';

function Shell({ children, wide, onHome }: { children: React.ReactNode; wide?: boolean; onHome?: () => void }) {
  return (
    <div className="min-h-dvh w-screen flex flex-col items-center justify-center overflow-y-auto bg-[#f7ead0] text-stone-900 px-4 py-6">
      {onHome && (
        <div className="w-full max-w-xl mb-2">
          <button type="button" onClick={onHome} className="text-sm font-semibold text-red-800 cursor-pointer">
            ← Trang chủ
          </button>
        </div>
      )}
      <div className="relative w-full max-w-xl">
        <img
          src="/images/ui-title-banner.png"
          alt="Gia phả dòng tộc"
          className="w-full h-auto rounded-xl shadow-lg border-2 border-amber-700/40"
        />
      </div>
      <div
        className={`mt-6 w-full ${wide ? 'max-w-lg' : 'max-w-md'} bg-white/85 backdrop-blur border border-amber-900/25 rounded-2xl shadow-xl p-6 space-y-3`}
      >
        {children}
      </div>
    </div>
  );
}

/** Cổng cho người chưa vào được: đăng nhập, đăng ký thành viên, hoặc chờ Admin duyệt. */
export function GuestGate(props: Props) {
  const { sessionUser, loginWithPassword, loginWithEmail } = props;
  const [mode, setMode] = useState<'landing' | 'login' | 'email' | 'register'>('landing');
  const [regBusy, setRegBusy] = useState(false);

  // Đã có phiên nhưng chưa được cấp quyền -> màn hình chờ duyệt (trừ lúc đang nộp hồ sơ).
  if (sessionUser && !(mode === 'register' && regBusy)) {
    return <PendingScreen {...props} sessionUser={sessionUser} />;
  }

  if (mode === 'landing') {
    return <LandingPage onLogin={() => setMode('login')} onRegister={() => setMode('register')} />;
  }

  if (mode === 'register') {
    return (
      <Shell wide onHome={() => setMode('landing')}>
        <RegisterForm existing={sessionUser} onBusy={setRegBusy} onBack={() => setMode('login')} />
      </Shell>
    );
  }

  return (
    <Shell onHome={() => setMode('landing')}>
      <LoginForm
        useEmail={mode === 'email'}
        onToggleEmail={() => setMode(mode === 'email' ? 'login' : 'email')}
        onRegister={() => setMode('register')}
        loginWithPassword={loginWithPassword}
        loginWithEmail={loginWithEmail}
      />
    </Shell>
  );
}

function LoginForm({
  useEmail,
  onToggleEmail,
  onRegister,
  loginWithPassword,
  loginWithEmail,
}: {
  useEmail: boolean;
  onToggleEmail: () => void;
  onRegister: () => void;
  loginWithPassword: Props['loginWithPassword'];
  loginWithEmail: Props['loginWithEmail'];
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="text-center space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setErr('');
        if (useEmail) {
          const r = await loginWithEmail(email, password);
          if (!r.ok) setErr(r.error ?? 'Đăng nhập không thành công.');
        } else {
          const got = await loginWithPassword(password);
          if (!got) setErr('Mật khẩu không đúng. Vui lòng kiểm tra lại.');
        }
        setBusy(false);
      }}
    >
      <h1 className="font-display font-bold text-xl text-red-900">Gia phả dòng tộc</h1>
      <p className="text-sm text-stone-600 leading-relaxed">
        {useEmail
          ? 'Đăng nhập bằng email và mật khẩu riêng của bạn.'
          : 'Phả đồ chỉ dành cho người trong họ. Nhập mật khẩu để vào.'}
      </p>
      {useEmail && (
        <input
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email"
          className={inputCls}
          autoFocus
        />
      )}
      <PasswordInput value={password} onChange={setPassword} placeholder="Mật khẩu" autoFocus={!useEmail} />
      {err && <p className="text-red-700 font-semibold text-sm">{err}</p>}
      <button
        type="submit"
        disabled={busy || !password.trim() || (useEmail && !email.trim())}
        className={btnCls}
      >
        {busy ? 'ĐANG ĐĂNG NHẬP…' : 'ĐĂNG NHẬP'}
      </button>
      <div className="flex flex-col gap-1.5 pt-1 text-sm">
        <button type="button" onClick={onToggleEmail} className="text-red-800 font-semibold underline cursor-pointer">
          {useEmail ? 'Dùng mật khẩu chung của dòng họ' : 'Đăng nhập bằng tài khoản riêng (email)'}
        </button>
        <button type="button" onClick={onRegister} className="text-red-800 font-semibold underline cursor-pointer">
          Chưa có tài khoản? Đăng ký thành viên
        </button>
      </div>
    </form>
  );
}

function ImagePick({
  label,
  required,
  hint,
  file,
  onChange,
}: {
  label: string;
  required?: boolean;
  hint?: string;
  file: File | null;
  onChange: (f: File | null) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const url = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return (
    <div>
      <div className="font-semibold text-stone-700 text-sm mb-1">
        {label} {required ? <span className="text-red-700">*</span> : <span className="text-stone-400 font-normal">(không bắt buộc)</span>}
      </div>
      {hint && <div className="text-xs text-stone-500 mb-1">{hint}</div>}
      <input
        ref={ref}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      {file ? (
        <div className="flex items-center gap-3">
          <img src={url} alt="" className="h-16 w-24 object-cover rounded-lg border border-stone-300" />
          <button type="button" onClick={() => onChange(null)} className="text-sm text-red-800 underline cursor-pointer">
            Bỏ ảnh này
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => ref.current?.click()}
          className="w-full py-2.5 border-2 border-dashed border-amber-700/50 rounded-xl text-sm font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 cursor-pointer"
        >
          📷 Chụp hoặc chọn ảnh
        </button>
      )}
    </div>
  );
}

function RegisterForm({
  existing,
  onBusy,
  onBack,
}: {
  existing: { id: string; email: string } | null;
  onBusy: (b: boolean) => void;
  onBack?: () => void;
}) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [phone, setPhone] = useState('');
  const [relation, setRelation] = useState('');
  const [proof, setProof] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr('');
    setNote('');
    if (fullName.trim().length < 3) return setErr('Vui lòng nhập họ tên thật đầy đủ.');
    if (!existing) {
      if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr('Email chưa đúng.');
      if (password.length < 8) return setErr('Mật khẩu tối thiểu 8 ký tự.');
      if (password !== confirm) return setErr('Hai ô mật khẩu chưa giống nhau.');
    }
    if (phone.replace(/\D/g, '').length < 9) return setErr('Vui lòng nhập số điện thoại.');
    if (!proof) return setErr('Cần ảnh giấy tờ chứng minh để Admin xác minh.');
    if (!consent) return setErr('Cần đồng ý việc thu thập ảnh giấy tờ để tiếp tục.');

    setBusy(true);
    onBusy(true);
    try {
      let userId = existing?.id ?? '';
      if (!existing) {
        const r = await signUpAccount(email, password, fullName);
        userId = r.userId;
        if (!r.hasSession) {
          setNote(
            'Máy chủ đang yêu cầu xác nhận email. Hãy mở email vừa nhận để xác nhận, rồi quay lại chọn "Đăng nhập bằng tài khoản riêng" để hoàn tất tải ảnh giấy tờ.',
          );
          return;
        }
      }
      await submitRegistration(
        userId,
        { fullName, phone, relation },
        [{ kind: 'giay-to' as const, file: proof }],
      );
      // Thành công: GuestGate sẽ chuyển sang màn hình chờ duyệt khi onBusy(false).
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Có lỗi khi gửi hồ sơ, vui lòng thử lại.');
    } finally {
      setBusy(false);
      onBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 text-left">
      <h1 className="font-display font-bold text-xl text-red-900 text-center">Đăng ký thành viên</h1>
      <p className="text-sm text-stone-600 leading-relaxed text-center">
        Nhập đúng <b>họ tên thật</b> và gửi 1 ảnh giấy tờ chứng minh người họ Phạm để trưởng họ xác minh. Duyệt xong bạn mới xem được gia phả.
      </p>
      <input className={inputCls} placeholder="Họ và tên thật (đúng như trên giấy tờ) *" value={fullName} onChange={(e) => setFullName(e.target.value)} />
      {existing ? (
        <div className="text-sm text-stone-600">Tài khoản: <b>{existing.email}</b></div>
      ) : (
        <>
          <input className={inputCls} type="email" autoComplete="email" inputMode="email" placeholder="Email *" value={email} onChange={(e) => setEmail(e.target.value)} />
          <PasswordInput value={password} onChange={setPassword} placeholder="Mật khẩu (tối thiểu 8 ký tự) *" />
          <PasswordInput value={confirm} onChange={setConfirm} placeholder="Nhập lại mật khẩu *" />
        </>
      )}
      <input className={inputCls} type="tel" inputMode="tel" placeholder="Số điện thoại *" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <input className={inputCls} placeholder="Quan hệ trong họ (vd: con ông Phạm Văn A, đời 6)" value={relation} onChange={(e) => setRelation(e.target.value)} />
      <ImagePick
        label="Ảnh giấy tờ chứng minh là người họ Phạm"
        required
        hint="Chỉ cần 1 ảnh, có đúng họ tên thật của bạn. Ví dụ: CCCD, sổ hộ khẩu hoặc giấy khai sinh."
        file={proof}
        onChange={setProof}
      />
      <label className="flex items-start gap-2 text-xs text-stone-700 leading-relaxed cursor-pointer">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 w-4 h-4 accent-red-800 shrink-0" />
        <span>
          Tôi đồng ý để Ban quản lý gia phả thu thập và lưu ảnh giấy tờ của tôi <b>chỉ để xác minh danh tính và quan hệ họ Phạm</b>.
          Ảnh được lưu riêng tư, chỉ Admin xem được.
        </span>
      </label>
      {err && <p className="text-red-700 font-semibold text-sm">{err}</p>}
      {note && <p className="text-amber-800 font-semibold text-sm">{note}</p>}
      <button type="submit" disabled={busy} className={btnCls}>
        {busy ? 'ĐANG GỬI HỒ SƠ…' : 'GỬI ĐĂNG KÝ'}
      </button>
      {onBack && (
        <button type="button" onClick={onBack} disabled={busy} className="w-full text-sm text-red-800 font-semibold underline cursor-pointer">
          ← Quay lại đăng nhập
        </button>
      )}
    </form>
  );
}

function PendingScreen({
  sessionUser,
  refreshSessionRole,
  logout,
}: Props & { sessionUser: { id: string; email: string } }) {
  const [reg, setReg] = useState<Registration | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = async () => {
    try {
      setErr('');
      setReg(await getMyRegistration());
    } catch (e) {
      setErr(
        e instanceof Error && /member_registrations|schema cache|does not exist/i.test(e.message)
          ? 'Máy chủ chưa cài chức năng đăng ký. Hãy báo trưởng họ.'
          : e instanceof Error ? e.message : 'Không đọc được hồ sơ.',
      );
      setReg(null);
    }
  };
  useEffect(() => { void load(); /* eslint-disable-next-line */ }, [sessionUser.id]);

  if (reg === undefined) {
    return <Shell><p className="text-center text-sm text-stone-600">Đang kiểm tra hồ sơ…</p></Shell>;
  }

  // Có tài khoản nhưng chưa nộp hồ sơ (vd: lần trước đăng ký dở) -> nộp bổ sung.
  if (reg === null) {
    return (
      <Shell wide>
        <RegisterForm
          existing={sessionUser}
          onBusy={(b) => { if (!b) void load(); }}
        />
        {err && <p className="text-red-700 text-sm font-semibold">{err}</p>}
        <button type="button" onClick={() => void logout()} className="w-full text-sm text-stone-600 underline cursor-pointer">
          Đăng xuất
        </button>
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="text-center space-y-3">
        <h1 className="font-display font-bold text-xl text-red-900">
          {reg.status === 'rejected' ? 'Hồ sơ chưa được duyệt' : 'Hồ sơ đang chờ duyệt'}
        </h1>
        <p className="text-sm text-stone-700 leading-relaxed">
          {reg.status === 'rejected' ? (
            <>
              Rất tiếc, hồ sơ của <b>{reg.full_name}</b> chưa được chấp nhận.
              {reg.note ? <> Ghi chú của Admin: <b>{reg.note}</b></> : null}
            </>
          ) : (
            <>
              Cảm ơn <b>{reg.full_name}</b>. Trưởng họ sẽ xác minh và duyệt. Duyệt xong, bấm “Kiểm tra lại” để vào xem gia phả.
            </>
          )}
        </p>
        <p className="text-xs text-stone-500">Tài khoản: {sessionUser.email}</p>
        {err && <p className="text-red-700 font-semibold text-sm">{err}</p>}
        {msg && <p className="text-amber-800 font-semibold text-sm">{msg}</p>}
        {reg.status !== 'rejected' && (
          <button
            type="button"
            disabled={busy}
            className={btnCls}
            onClick={async () => {
              setBusy(true);
              setMsg('');
              const r = await refreshSessionRole();
              setBusy(false);
              if (r === 'guest') {
                await load();
                setMsg('Hồ sơ vẫn đang chờ duyệt. Bạn quay lại sau nhé.');
              }
            }}
          >
            {busy ? 'ĐANG KIỂM TRA…' : 'KIỂM TRA LẠI'}
          </button>
        )}
        <button type="button" onClick={() => void logout()} className="w-full text-sm text-stone-600 underline cursor-pointer">
          Đăng xuất
        </button>
      </div>
    </Shell>
  );
}
