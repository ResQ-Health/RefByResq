// Shared form parts. Every form in the app uses these, so fields, errors and buttons look and behave the same:
//  - labels above fields, one error line under the field, hints in grey
//  - phone with a country flag (as on sign-in), date of birth as DD / MM / YYYY (not the US-style native picker)
//  - password with Show and live rules
//  - FormActions: on phones a bar fixed to the bottom (the tab bar steps aside); on larger screens the buttons sit
//    at the end of the form, primary on the right. Buttons are 52 px tall on phones and 48 px elsewhere.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { COUNTRIES, type Dial } from '../auth/validation';
import { Icon } from './Icon';
import './forms.css';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

function Err({ id, children }: { id: string; children?: string }) {
  return children ? <p id={id} className="field-err" role="alert"><Icon name="alert" size={14} />{children}</p> : null;
}

/* ---------- Phone with country flag ---------- */
export function PhoneField({ label = 'Phone number', dial, onDial, value, onChange, error, hint, optional, id, autoComplete = 'off' }: {
  label?: string; dial: Dial; onDial?: (d: Dial) => void; value: string; onChange: (v: string) => void; error?: string; hint?: string; optional?: boolean; id?: string; autoComplete?: string;
}) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <div className={cx('field', error && 'field-error si-phone-err')}>
      <label htmlFor={fid}>{label}{optional ? <span className="optional"> (optional)</span> : null}</label>
      <div className="si-phone">
        <div className="cc">
          {onDial ? (
            <select aria-label="Country code" value={dial} onChange={(e) => onDial(e.target.value as Dial)}>
              {COUNTRIES.map((c) => <option key={c.dial} value={c.dial}>{c.label} {c.dial}</option>)}
            </select>
          ) : null}
          <span className="cc-face" aria-hidden={onDial ? true : undefined}><i className={`cc-fl cc-fl-${dial.slice(1)}`} /><b>{dial}</b>{onDial ? <Icon name="chevronRight" size={14} /> : null}</span>
        </div>
        <input id={fid} type="tel" inputMode="tel" autoComplete={autoComplete} placeholder="0801 234 5678" value={value} onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined} aria-describedby={error ? `${fid}-err` : hint ? `${fid}-hint` : undefined} />
      </div>
      {error ? <Err id={`${fid}-err`}>{error}</Err> : hint ? <p id={`${fid}-hint`} className="field-hint">{hint}</p> : null}
    </div>
  );
}

/* ---------- Date of birth: DD / MM / YYYY ---------- */
/** value and onChange use YYYY-MM-DD; partial input is kept until it is a whole date. */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Month from what was typed: 1–12 (or 01–12), or a name (3 letters is enough; fewer if only one month fits). */
function monthFrom(text: string): string {
  const t = text.trim().toLowerCase();
  if (/^\d{1,2}$/.test(t)) { const n = Number(t); return n >= 1 && n <= 12 ? String(n).padStart(2, '0') : ''; }
  if (!t) return '';
  const hits = MONTHS.filter((m) => m.toLowerCase().startsWith(t));
  return hits.length === 1 || (t.length >= 3 && hits.length) ? String(MONTHS.indexOf(hits[0]!) + 1).padStart(2, '0') : '';
}

/** A small type-or-pick box: the list opens on focus or the arrow, filters as you type, and works with arrow keys and Enter. */
function ComboPart({ label, value, options, onType, onPick, placeholder, inputMode, inputRef, invalid, onBackspaceEmpty, id, wide }: {
  label: string; value: string; options: { value: string; label: string }[]; onType: (raw: string) => void; onPick: (value: string, label: string) => void;
  placeholder: string; inputMode: 'numeric' | 'text'; inputRef: React.RefObject<HTMLInputElement | null>; invalid?: boolean; onBackspaceEmpty?: () => void; id?: string; wide?: boolean;
}) {
  const auto = useId();
  const lid = `${id ?? auto}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!open || active < 0) return;
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);
  const pick = (o: { value: string; label: string }) => { onPick(o.value, o.label); setOpen(false); setActive(-1); };
  return (
    <div className={cx('dob-part combo', wide && 'dob-y')}>
      <label htmlFor={id ?? auto}>{label}</label>
      <div className="combo-box">
        <input ref={inputRef} id={id ?? auto} inputMode={inputMode} autoComplete="off" placeholder={placeholder} value={value}
          role="combobox" aria-expanded={open} aria-controls={lid} aria-autocomplete="list" aria-invalid={invalid ? true : undefined}
          aria-activedescendant={open && active >= 0 ? `${lid}-${active}` : undefined}
          onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)}
          onChange={(e) => { onType(e.target.value); setOpen(true); setActive(-1); }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((i) => Math.min(options.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Enter' && open && active >= 0 && options[active]) { e.preventDefault(); pick(options[active]!); }
            else if (e.key === 'Escape') setOpen(false);
            else if (e.key === 'Backspace' && !value) onBackspaceEmpty?.();
          }} />
        <button type="button" className="combo-btn" tabIndex={-1} aria-hidden="true" onMouseDown={(e) => e.preventDefault()}
          onClick={() => { setOpen((o) => !o); inputRef.current?.focus(); }}><Icon name="chevronDown" size={16} /></button>
      </div>
      {open && options.length ? (
        <ul ref={listRef} id={lid} className="combo-list" role="listbox" aria-label="Suggestions">
          {options.map((o, i) => (
            <li key={o.value} id={`${lid}-${i}`} role="option" aria-selected={i === active} className={i === active ? 'on' : ''}
              onMouseDown={(e) => { e.preventDefault(); pick(o); }}>{o.label}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function DateField({ label, value, onChange, error, hint, id }: { label: string; value: string; onChange: (ymd: string) => void; error?: string; hint?: string; id?: string }) {
  const auto = useId();
  const fid = id ?? auto;
  const split = (v: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return m ? { d: m[3]!, m: m[2]!, y: m[1]! } : null; };
  const nameOf = (mm: string) => (mm ? MONTHS[Number(mm) - 1] ?? mm : '');
  const [parts, setParts] = useState(() => split(value) ?? { d: '', m: '', y: '' });
  const [mText, setMText] = useState(() => nameOf(split(value)?.m ?? ''));
  const last = useRef(value);
  useEffect(() => { if (value !== last.current) { last.current = value; const p = split(value) ?? { d: '', m: '', y: '' }; setParts(p); setMText(nameOf(p.m)); } }, [value]);
  const refs = { d: useRef<HTMLInputElement>(null), m: useRef<HTMLInputElement>(null), y: useRef<HTMLInputElement>(null) };
  const emit = (next: { d: string; m: string; y: string }) => {
    setParts(next);
    const ymd = next.d.length && next.m.length && next.y.length === 4 ? `${next.y}-${next.m.padStart(2, '0')}-${next.d.padStart(2, '0')}` : '';
    last.current = ymd;
    onChange(ymd);
  };
  const setDay = (raw: string) => {
    const v = raw.replace(/\D/g, '').slice(0, 2);
    emit({ ...parts, d: v });
    if (v.length === 2) refs.m.current?.focus();
  };
  const typeMonth = (raw: string) => {
    const t = raw.slice(0, 12);
    setMText(t);
    const m = monthFrom(t);
    emit({ ...parts, m });
    if (m && /^\d{2}$/.test(t.trim())) refs.y.current?.focus();
  };
  const pickMonth = (mm: string) => { setMText(nameOf(mm)); emit({ ...parts, m: mm }); refs.y.current?.focus(); };
  const typeYear = (raw: string) => emit({ ...parts, y: raw.replace(/\D/g, '').slice(0, 4) });
  const thisYear = new Date().getFullYear();
  const mq = mText.trim().toLowerCase();
  const monthOptions = MONTHS.map((n, i) => ({ value: String(i + 1).padStart(2, '0'), label: n }))
    .filter((o) => !mq || monthFrom(mText) === o.value || o.label.toLowerCase().startsWith(mq) || /^\d+$/.test(mq));
  const yearOptions = Array.from({ length: 121 }, (_, i) => String(thisYear - i)).filter((y) => y.startsWith(parts.y)).slice(0, 121).map((y) => ({ value: y, label: y }));
  const desc = error ? `${fid}-err` : hint ? `${fid}-hint` : undefined;
  return (
    <fieldset className={cx('field dob', error && 'field-error')} aria-describedby={desc}>
      <legend id={`${fid}-l`}>{label}</legend>
      <div className="dob-row">
        <label className="dob-part"><span>Day</span><input ref={refs.d} id={fid} inputMode="numeric" autoComplete="off" placeholder="DD" value={parts.d} onChange={(e) => setDay(e.target.value)} aria-invalid={error ? true : undefined} /></label>
        <ComboPart label="Month" value={mText} options={monthOptions} onType={typeMonth} onPick={(v) => pickMonth(v)} placeholder="MM" inputMode="text" inputRef={refs.m}
          invalid={!!error} onBackspaceEmpty={() => refs.d.current?.focus()} />
        <ComboPart label="Year" value={parts.y} options={yearOptions} onType={typeYear} onPick={(v) => emit({ ...parts, y: v })} placeholder="YYYY" inputMode="numeric" inputRef={refs.y}
          invalid={!!error} onBackspaceEmpty={() => refs.m.current?.focus()} wide />
      </div>
      {error ? <Err id={`${fid}-err`}>{error}</Err> : hint ? <p id={`${fid}-hint`} className="field-hint">{hint}</p> : null}
    </fieldset>
  );
}

/* ---------- Password with Show ---------- */
export function PasswordField({ label, value, onChange, error, hint, autoComplete = 'new-password', id, optional }: { label: string; value: string; onChange: (v: string) => void; error?: string; hint?: string; autoComplete?: string; id?: string; optional?: boolean }) {
  const auto = useId();
  const fid = id ?? auto;
  const [show, setShow] = useState(false);
  return (
    <div className={cx('field si-pw', error && 'field-error')}>
      <label htmlFor={fid}>{label}{optional ? <span className="optional"> (optional)</span> : null}</label>
      <input id={fid} type={show ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${fid}-err` : hint ? `${fid}-hint` : undefined} />
      <button type="button" className="si-eye" onClick={() => setShow((s) => !s)} aria-pressed={show} aria-label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}>{show ? 'Hide' : 'Show'}</button>
      {error ? <Err id={`${fid}-err`}>{error}</Err> : hint ? <p id={`${fid}-hint`} className="field-hint">{hint}</p> : null}
    </div>
  );
}

export function PasswordRules({ pw, pw2, rule }: { pw: string; pw2: string; rule?: string }) {
  return (
    <ul className="si-pwlist" aria-live="polite">
      <li className={pw.length >= 8 ? 'ok' : ''}>At least 8 characters</li>
      <li className={pw && pw === pw2 ? 'ok' : ''}>Both passwords match</li>
      {rule && pw.length >= 8 ? <li className="no">{rule}</li> : null}
    </ul>
  );
}

/* ---------- Bottom actions ---------- */
/** Marks the page as a form: on phones the tab bar hides and FormActions sticks to the bottom. */
export function useFormMode() {
  useEffect(() => {
    document.body.classList.add('form-mode');
    return () => document.body.classList.remove('form-mode');
  }, []);
}

export function FormActions({ children, note }: { children: ReactNode; note?: ReactNode }) {
  useFormMode();
  return (
    <div className="form-actions">
      {note ? <p className="form-actions-note">{note}</p> : null}
      <div className="form-actions-row">{children}</div>
    </div>
  );
}

/** A titled group of fields inside a form. */
export function FormSection({ title, sub, children, aside }: { title: string; sub?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  const id = useId();
  return (
    <section className="form-sec card" aria-labelledby={id}>
      <div className="form-sec-head"><div><h2 id={id}>{title}</h2>{sub ? <p>{sub}</p> : null}</div>{aside}</div>
      <div className="form-sec-body">{children}</div>
    </section>
  );
}
