// Preview builds only (npm run build:preview). Shows the app inside a frame of a chosen width so the
// phone, tablet and desktop layouts switch for real, the same way the website's design canvas does.
import { useEffect, useState } from 'react';
import './harness.css';

type SizeId = 'auto' | 'wide' | 'desktop' | 'tablet' | 'lg' | 'sm';
const SIZES: { id: SizeId; name: string; dims: string; width: string; kind: 'au' | 'tv' | 'pc' | 'ph' }[] = [
  { id: 'auto', name: 'Auto', dims: 'Fit window', width: '100%', kind: 'au' },
  { id: 'wide', name: 'Wide', dims: '1920 × 1080', width: '1920px', kind: 'tv' },
  { id: 'desktop', name: 'Desktop', dims: '1440 × 900', width: '1440px', kind: 'pc' },
  { id: 'tablet', name: 'Tablet', dims: '820 × 1180', width: '820px', kind: 'ph' },
  { id: 'lg', name: 'Large mobile', dims: '430 × 932', width: '430px', kind: 'ph' },
  { id: 'sm', name: 'Small mobile', dims: '375 × 667', width: '375px', kind: 'ph' },
];
const ICONS: Record<string, string> = {
  au: 'M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4',
  tv: 'M3 7h18v13H3zM8 3l4 4 4-4',
  pc: 'M3 4h18v12H3zM8 20h8M12 16v4',
  ph: 'M6 2h12v20H6zM11 18h2',
};
const Svg = ({ d, size = 24 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);

function readTheme(): 'light' | 'dark' {
  try {
    const v = localStorage.getItem('rbr_theme');
    if (v === 'light' || v === 'dark') return v;
  } catch { /* storage blocked */ }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function Harness() {
  const [size, setSize] = useState<SizeId>(() => {
    try { return (sessionStorage.getItem('rbr_preview_size') as SizeId) || 'auto'; } catch { return 'auto'; }
  });
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(readTheme);
  const cur = SIZES.find((s) => s.id === size) ?? SIZES[0]!;

  useEffect(() => {
    try { sessionStorage.setItem('rbr_preview_size', size); } catch { /* ignore */ }
  }, [size]);

  const pickTheme = (t: 'light' | 'dark') => {
    setTheme(t);
    try { localStorage.setItem('rbr_theme', t); } catch { /* ignore */ }
    // The app listens for storage changes; the frame reloads only if the browser does not deliver them.
    const frame = document.querySelector<HTMLIFrameElement>('.pv-frame');
    frame?.contentWindow?.postMessage({ type: 'rbr-theme', theme: t }, window.location.origin);
  };

  return (
    <div className={`pv ${size === 'auto' ? '' : 'pv-on'} pv-${theme}`}>
      <iframe className="pv-frame" title="RefByResQ" src="./index.html?frame=1" style={{ width: cur.width }} />
      <div className={`pv-sw${open ? ' open' : ''}`}>
        <button type="button" className="pv-t" aria-label="Preview size and theme" aria-expanded={open} onClick={() => setOpen(true)}>
          <Svg d={ICONS[cur.kind]!} size={22} />
          <span className="pv-tl"><small>Screen size</small><b>{cur.name} · {theme === 'dark' ? 'Dark' : 'Light'}</b></span>
          <Svg d="M6 15l6-6 6 6" size={16} />
        </button>
        <div className="pv-p" role="group" aria-label="Preview size">
          {SIZES.map((s) => (
            <button key={s.id} type="button" className={`pv-i${s.id === size ? ' act' : ''}`} aria-pressed={s.id === size} onClick={() => { setSize(s.id); setOpen(false); }}>
              <Svg d={ICONS[s.kind]!} /><b>{s.name}</b><small>{s.dims}</small>
            </button>
          ))}
          <div className="pv-th" role="group" aria-label="Theme">
            <button type="button" className={theme === 'light' ? 'act' : ''} aria-pressed={theme === 'light'} onClick={() => pickTheme('light')}>Light</button>
            <button type="button" className={theme === 'dark' ? 'act' : ''} aria-pressed={theme === 'dark'} onClick={() => pickTheme('dark')}>Dark</button>
          </div>
          <div className="pv-f">
            <span>{cur.dims}</span>
            <button type="button" className="pv-x" aria-label="Collapse" onClick={() => setOpen(false)}><Svg d="M15 6l-6 6 6 6" size={20} /></button>
          </div>
        </div>
      </div>
    </div>
  );
}
