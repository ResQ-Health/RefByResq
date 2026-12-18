// Settings route: the account settings page, plus preview controls in preview builds.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SettingsPage as AccountSettings } from './account';
import { invalidate } from '../data/store';
import { isMock } from '../lib/env';
import { KEYS, write } from '../lib/storage';
import { Icon } from '../ui/Icon';

export function SettingsPage() {
  return <AccountSettings previewControls={isMock ? <MockControls /> : undefined} />;
}

function MockControls() {
  const [scenario, setScenario] = useState<string>(() => localStorage.getItem(KEYS.mockScenario) ?? 'normal');
  const [list, setList] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    if (import.meta.env.VITE_DATA_MODE === 'mock') void import('../api/mock/server').then((m) => setList(m.MOCK_SCENARIOS));
  }, []);
  return (
    <section className="settings-group" aria-labelledby="mock">
      <h2 id="mock" className="section-title">Preview controls</h2>
      <div className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label htmlFor="scenario" style={{ fontWeight: 700, color: 'var(--text)', fontSize: 14 }}>Simulate</label>
        <select id="scenario" className="select" value={scenario} onChange={(e) => {
          setScenario(e.target.value);
          write(KEYS.mockScenario, e.target.value);
        }}>
          {list.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
        <p className="muted" style={{ fontSize: 13 }}>Applies to the next request. Use it to see offline, slow, empty and error states.</p>
        <Link to="/home" className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }}><Icon name="home" size={16} />Go to Home</Link>
        <button type="button" className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => {
          if (import.meta.env.VITE_DATA_MODE === 'mock') void import('../api/mock/results').then((m) => { m.simulateCritical(); invalidate('results'); invalidate('notices'); });
        }}><Icon name="alert" size={16} />Send an urgent result</button>
      </div>
    </section>
  );
}

