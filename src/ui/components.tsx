import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type MouseEvent, type ReactNode,
} from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { Icon, type IconName } from './Icon';
import type { Tone, StateView } from '../domain/status';
import type { ProblemView } from '../api/errors';
import { initials } from '../lib/format';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/* ---------- Button ---------- */
type Variant = 'primary' | 'secondary' | 'quiet' | 'danger';
type Size = 'sm' | 'md' | 'lg';
interface BtnBase { variant?: Variant; size?: Size; icon?: IconName; full?: boolean; loading?: boolean }

export function Button({ variant = 'secondary', size = 'md', icon, full, loading, children, className, disabled, onClick, type = 'button', ...rest }: BtnBase & ButtonHTMLAttributes<HTMLButtonElement>) {
  const busy = useRef(false);
  // Blocks double taps from sending the same action twice while it runs.
  const handle = async (e: MouseEvent<HTMLButtonElement>) => {
    if (busy.current || loading) {
      e.preventDefault();
      return;
    }
    busy.current = true;
    try {
      await onClick?.(e);
    } finally {
      busy.current = false;
    }
  };
  return (
    <button
      type={type}
      className={cx('btn', `btn-${variant}`, `btn-${size}`, full && 'btn-full', className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onClick={handle}
      {...rest}
    >
      {loading ? <Spinner size={size === 'sm' ? 14 : 18} /> : icon ? <Icon name={icon} size={size === 'sm' ? 16 : 20} /> : null}
      <span>{children}</span>
    </button>
  );
}

export function ButtonLink({ variant = 'secondary', size = 'md', icon, full, children, className, ...rest }: BtnBase & LinkProps) {
  return (
    <Link className={cx('btn', `btn-${variant}`, `btn-${size}`, full && 'btn-full', className)} {...rest}>
      {icon ? <Icon name={icon} size={size === 'sm' ? 16 : 20} /> : null}
      <span>{children}</span>
    </Link>
  );
}

export function IconButton({ icon, label, badge, className, ...rest }: { icon: IconName; label: string; badge?: number } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={cx('icon-btn', className)} aria-label={badge ? `${label}, ${badge} new` : label} {...rest}>
      <Icon name={icon} size={22} />
      {badge ? <span className="dot-badge" aria-hidden="true" /> : null}
    </button>
  );
}

export function Spinner({ size = 18, label }: { size?: number; label?: string }) {
  return <span className="spinner" style={{ width: size, height: size }} role={label ? 'status' : undefined} aria-label={label} />;
}

/* ---------- Chips and badges ---------- */
const TONE_CLASS: Record<Tone, string> = { neutral: 'c-n', progress: 'c-p', done: 'c-d', stopped: 'c-s' };

export function Chip({ tone = 'neutral', children, size = 'md' }: { tone?: Tone; children: ReactNode; size?: 'sm' | 'md' }) {
  return <span className={cx('chip', TONE_CLASS[tone], size === 'sm' && 'chip-sm')}>{children}</span>;
}

/** Shows one derived state (booking, payment or delivery). The word is always present, never colour alone. */
export function StateChip({ state, prefix, size }: { state: StateView; prefix?: string; size?: 'sm' | 'md' }) {
  return (
    <Chip tone={state.tone} size={size}>
      {prefix ? <span className="visually-hidden">{prefix}: </span> : null}
      {state.label}
    </Chip>
  );
}

export function CountBadge({ count, label }: { count: number; label?: string }) {
  if (count <= 0) return null;
  return <span className="count-badge" aria-label={label ? `${count} ${label}` : undefined}>{count > 99 ? '99+' : count}</span>;
}

/* ---------- Surfaces ---------- */
export function Card({ children, className, as: As = 'section', ...rest }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'article' } & HTMLAttributes<HTMLElement>) {
  return <As className={cx('card', className)} {...rest}>{children}</As>;
}

export function Avatar({ name, tone = 'neutral', size = 42, icon, src }: { name?: string; tone?: Tone; size?: number; icon?: IconName; src?: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={cx('avatar', TONE_CLASS[tone], src && !broken && 'avatar-photo')} style={{ width: size, height: size, fontSize: Math.round(size * 0.32) }} aria-hidden="true">
      {src && !broken ? <img src={src} alt="" width={size} height={size} onError={() => setBroken(true)} /> : icon ? <Icon name={icon} size={Math.round(size * 0.48)} /> : initials(name)}
    </span>
  );
}

/* ---------- Grouped list (iOS-style) ---------- */
export function List({ children, label }: { children: ReactNode; label?: string }) {
  return <ul className="list" aria-label={label}>{children}</ul>;
}

interface RowProps { leading?: ReactNode; title: ReactNode; subtitle?: ReactNode; trailing?: ReactNode; to?: string; onClick?: () => void; chevron?: boolean; aside?: ReactNode }
/** `aside` sits next to the row, outside its link, for a second action (never a button inside a button). */
export function ListRow({ leading, title, subtitle, trailing, to, onClick, chevron, aside }: RowProps) {
  const inner = (
    <>
      {leading ? <span className="row-lead">{leading}</span> : null}
      <span className="row-text">
        <span className="row-title">{title}</span>
        {subtitle ? <span className="row-sub">{subtitle}</span> : null}
      </span>
      {trailing ? <span className="row-trail">{trailing}</span> : null}
      {chevron || to ? <Icon name="chevronRight" size={18} className="row-chev" /> : null}
    </>
  );
  return (
    <li className={cx('row-li', aside ? 'row-li-aside' : undefined)}>
      {to ? <Link className="row row-link" to={to}>{inner}</Link>
        : onClick ? <button type="button" className="row row-link" onClick={onClick}>{inner}</button>
          : <div className="row">{inner}</div>}
      {aside ? <span className="row-aside">{aside}</span> : null}
    </li>
  );
}

/* ---------- Forms ---------- */
interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> { label: string; hint?: string; error?: string; optional?: boolean }
export function TextField({ label, hint, error, optional, id, className, ...rest }: FieldProps) {
  const auto = useId();
  const fid = id ?? auto;
  const hintId = hint ? `${fid}-hint` : undefined;
  const errId = error ? `${fid}-err` : undefined;
  return (
    <div className={cx('field', error && 'field-error', className)}>
      <label htmlFor={fid}>{label}{optional ? <span className="optional"> (optional)</span> : null}</label>
      <input id={fid} aria-invalid={error ? true : undefined} aria-describedby={[hintId, errId].filter(Boolean).join(' ') || undefined} {...rest} />
      {hint && !error ? <p id={hintId} className="field-hint">{hint}</p> : null}
      {error ? <p id={errId} className="field-err" role="alert"><Icon name="alert" size={14} />{error}</p> : null}
    </div>
  );
}

export function Segmented<T extends string>({ label, options, value, onChange, full }: { label: string; options: { value: T; label: string; icon?: IconName }[]; value: T; onChange: (v: T) => void; full?: boolean }) {
  return (
    <div className={cx('seg', full && 'seg-full')} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className={cx(o.value === value && 'on')} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.icon ? <Icon name={o.icon} size={16} /> : null}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- Sheet (dialog) ---------- */
export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      const prev = document.activeElement as HTMLElement | null;
      d.showModal(); // native focus trap, Esc to close, inert background
      document.documentElement.classList.add('no-scroll');
      return () => {
        document.documentElement.classList.remove('no-scroll');
        // If the button that opened the sheet is gone (for example after cancelling), focus the page title.
        if (prev && prev.isConnected) prev.focus?.();
        else document.querySelector<HTMLElement>('main h1, h1')?.focus({ preventScroll: true });
      };
    }
    if (!open && d.open) d.close();
    return undefined;
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="sheet-body">
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head">
          <h2 id={titleId}>{title}</h2>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </div>
        <div className="sheet-content">{children}</div>
        {footer ? <div className="sheet-foot">{footer}</div> : null}
      </div>
    </dialog>
  );
}

/* ---------- Feedback ---------- */
export function Banner({ tone = 'neutral', icon = 'info', children, action, onDismiss }: { tone?: Tone | 'danger'; icon?: IconName; children: ReactNode; action?: ReactNode; onDismiss?: () => void }) {
  return (
    <div className={cx('banner', tone === 'danger' ? 'banner-danger' : TONE_CLASS[tone])} role="status">
      <Icon name={icon} size={18} />
      <div className="banner-text">{children}</div>
      {action}
      {onDismiss ? <IconButton icon="close" label="Dismiss" onClick={onDismiss} className="icon-btn-sm" /> : null}
    </div>
  );
}

export function EmptyState({ icon = 'info', title, body, action }: { icon?: IconName; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon name={icon} size={26} /></span>
      <h2>{title}</h2>
      {body ? <p>{body}</p> : null}
      {action}
    </div>
  );
}

export function ErrorState({ problem, onRetry }: { problem: ProblemView; onRetry?: () => void | Promise<void> }) {
  return (
    <div className="empty" role="alert">
      <span className="empty-icon c-s"><Icon name="alert" size={26} /></span>
      <h2>{problem.title}</h2>
      <p>{problem.detail}</p>
      {problem.retryable && onRetry ? <Button variant="secondary" icon="refresh" onClick={onRetry}>Try again</Button> : null}
    </div>
  );
}

/** Shown only if loading takes longer than `delay`, so fast answers never flash a skeleton. */
const MARK = [
  ['#1467d1', 'M107.77,64.66H86.22V43.11H102A43,43,0,0,1,107.77,64.66Z'], ['#2296ee', 'M102,43.11H64.66V21.55A43.1,43.1,0,0,1,102,43.11Z'],
  ['#5fefe8', 'M64.66,64.66H86.22A43.23,43.23,0,0,1,64.66,102V64.66Z'], ['#1ca1e5', 'M64.66,86.22V102a43,43,0,0,1-21.55,5.76V86.22Z'],
  ['#c454d8', 'M64.66,0V21.55H43.11V5.76A43,43,0,0,1,64.66,0Z'], ['#ae49db', 'M43.11,64.66V86.22a43,43,0,0,1-21.56-5.76A43.65,43.65,0,0,1,5.76,64.66H43.11Z'],
  ['#ff96fb', 'M43.11,21.55V43.11H21.55A43,43,0,0,1,34.18,12.62a43.57,43.57,0,0,1,8.93-6.86Z'], ['#7b2dc9', 'M21.55,43.11V64.66H5.76A43,43,0,0,1,0,43.11Z'],
] as const;

/** The ResQ mark, turning slowly. Used for the move from the welcome page into the app. */
export function Loader({ size = 40, label = 'Loading', minHeight, delay = 250, inline }: { size?: number; label?: string; minHeight?: number | string; delay?: number; inline?: boolean }) {
  const [show, setShow] = useState(delay === 0);
  useEffect(() => {
    if (delay === 0) return;
    const t = setTimeout(() => setShow(true), delay);
    return () => clearTimeout(t);
  }, [delay]);
  const mark = (
    <span className="rq-loader-mark" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 107.77 107.77" width={size} height={size}>{MARK.map(([f, d]) => <path key={d} fill={f} d={d} />)}</svg>
    </span>
  );
  if (inline) return <span className={`rq-loader inline${show ? ' on' : ''}`} role="status" aria-label={label}>{mark}</span>;
  return (
    <div className={`rq-loader${show ? ' on' : ''}`} style={minHeight !== undefined ? { minHeight } : undefined} role="status" aria-label={label}>
      {mark}
    </div>
  );
}

export function Skeleton({ w = '100%', h = 16, r = 8, delay = 250 }: { w?: number | string; h?: number | string; r?: number; delay?: number }) {
  const [show, setShow] = useState(delay === 0);
  useEffect(() => {
    if (delay === 0) return;
    const t = setTimeout(() => setShow(true), delay);
    return () => clearTimeout(t);
  }, [delay]);
  return <span className="skeleton" style={{ width: w, height: h, borderRadius: r, visibility: show ? 'visible' : 'hidden' }} aria-hidden="true" />;
}

export function PageHeader({ title, eyebrow, actions, back }: { title: string; eyebrow?: ReactNode; actions?: ReactNode; back?: { to: string; label: string } }) {
  return (
    <header className="page-head">
      {back ? <Link to={back.to} className="back-link"><Icon name="chevronLeft" size={18} />{back.label}</Link> : null}
      <div className="page-head-row">
        <div>
          {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
          <h1 className="display page-title" tabIndex={-1}>{title}</h1>
        </div>
        {actions ? <div className="page-actions">{actions}</div> : null}
      </div>
    </header>
  );
}

/* ---------- Toasts ---------- */
interface Toast { id: number; tone: Tone | 'danger'; title: string; body?: string }
const ToastCtx = createContext<(t: Omit<Toast, 'id'>) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = ++seq.current;
    setToasts((ts) => [...ts.slice(-2), { ...t, id }]);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="region" aria-label="Notifications" aria-live="polite">
        {toasts.map((t) => <ToastItem key={t.id} toast={t} onDone={() => dismiss(t.id)} />)}
      </div>
    </ToastCtx.Provider>
  );
}

function ToastItem({ toast, onDone }: { toast: Toast; onDone: () => void }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const t = setTimeout(onDone, toast.tone === 'danger' || toast.tone === 'stopped' ? 8000 : 4500);
    return () => clearTimeout(t);
  }, [paused, onDone, toast.tone]);
  return (
    <div className={cx('toast', toast.tone === 'danger' ? 'toast-danger' : TONE_CLASS[toast.tone as Tone])} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <Icon name={toast.tone === 'danger' || toast.tone === 'stopped' ? 'alert' : 'check'} size={18} />
      <div className="toast-text"><b>{toast.title}</b>{toast.body ? <span>{toast.body}</span> : null}</div>
      <IconButton icon="close" label="Dismiss" onClick={onDone} className="icon-btn-sm" />
    </div>
  );
}

export const useToast = () => useContext(ToastCtx);
