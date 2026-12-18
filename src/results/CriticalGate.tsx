// The urgent-result screen, kept small because every signed-in page loads it.
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { features } from '../lib/features';
import { Button } from '../ui/components';
import { Icon } from '../ui/Icon';
import { pendingCritical, useResults } from './data';

/**
 * An unacknowledged urgent result covers every screen until the doctor opens it.
 * It cannot be closed: the only way on is to review the result.
 */
export function CriticalGate() {
  const res = useResults();
  const pending = pendingCritical(res.data?.results);
  const location = useLocation();
  const navigate = useNavigate();
  const ref = useRef<HTMLDialogElement>(null);
  const onThatResult = pending.some((p) => location.pathname === `/results/${p.id}` || location.pathname === `/results/${encodeURIComponent(p.id)}`);
  const show = features.resultsApi && pending.length > 0 && !onThatResult;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (show && !d.open) d.showModal();
    if (!show && d.open) d.close();
  }, [show]);
  if (!features.resultsApi) return null;
  const first = pending[0];
  return (
    <dialog ref={ref} className="sheet gate" role="alertdialog" aria-labelledby="gate-h" aria-describedby="gate-d" onCancel={(e) => e.preventDefault()}>
      {first ? (
        <div className="sheet-body gate-body">
          <div className="gate-icon" aria-hidden="true"><Icon name="alert" size={30} /></div>
          <h2 id="gate-h">Urgent result</h2>
          <p id="gate-d"><b>{first.patientName}</b>, {first.scanLabel}. {first.facilityName} flagged a finding that needs you now.</p>
          {pending.length > 1 ? <p className="muted">{pending.length - 1} more urgent {pending.length - 1 === 1 ? 'result' : 'results'} waiting.</p> : null}
          <Button variant="primary" size="lg" full onClick={() => navigate(`/results/${encodeURIComponent(first.id)}`)}>Open result</Button>
        </div>
      ) : null}
    </dialog>
  );
}

