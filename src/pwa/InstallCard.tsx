import { useEffect, useState } from 'react';
import { usePwa, type NudgeMoment } from './pwa';
import { Button, Sheet } from '../ui/components';
import { Icon } from '../ui/Icon';
import './nudge.css';

/** Offers installation calmly. Hidden when installed or unsupported; after "Not now" it backs off (7 days, 30 days, then
 * only in Settings), and it stays out of the way in a session where a nudge already showed. */
export function InstallCard({ force = false }: { force?: boolean }) {
  const { installMode, install, installDismissed, dismissInstall, nudgedThisSession } = usePwa();
  const [guide, setGuide] = useState(false);
  if (installMode === 'installed' || installMode === 'unsupported') return null;
  if ((installDismissed || nudgedThisSession) && !force) return null;

  return (
    <section className="install-card" aria-labelledby="install-title">
      <img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" width={48} height={48} />
      <div className="install-text">
        <h2 id="install-title">Install RefByResQ</h2>
        <p>Open it from your home screen in one tap.</p>
      </div>
      <div className="install-actions">
        {installMode === 'prompt'
          ? <Button variant="primary" size="sm" onClick={() => void install()}>Install</Button>
          : <Button variant="primary" size="sm" onClick={() => setGuide(true)}>How to install</Button>}
        {!force ? <Button variant="quiet" size="sm" onClick={dismissInstall}>Not now</Button> : null}
      </div>
      <IosGuide open={guide} onClose={() => setGuide(false)} />
    </section>
  );
}

function IosGuide({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Add to your Home Screen">
      <ol className="ios-steps">
        <li><span className="ios-num">1</span><span>Tap <b>Share</b> <Icon name="share" size={18} className="inline-icon" /> in Safari's toolbar.</span></li>
        <li><span className="ios-num">2</span><span>Scroll and tap <b>Add to Home Screen</b>.</span></li>
        <li><span className="ios-num">3</span><span>Tap <b>Add</b>. RefByResQ opens like any other app.</span></li>
      </ol>
      <p className="muted" style={{ marginTop: 12, fontSize: 13.5 }}>On iPhone this works in Safari. If you are in another browser, open this page in Safari first.</p>
    </Sheet>
  );
}

const NUDGE_TEXT: Record<NudgeMoment, string> = {
  welcome: 'Add RefByResQ to your home screen to open it in one tap.',
  'first-referral': 'Install RefByResQ to open your referrals in one tap and get updates as they happen.',
};

/** One quiet line at a good moment (after sign-up, after the first referral). Never a pop-up; once per moment and
 * once per session, on phones and tablets only. "Not now" counts as dismissing the install card. */
export function InstallNudge({ moment }: { moment: NudgeMoment }) {
  const { installMode, install, dismissInstall, takeNudge } = usePwa();
  const [show, setShow] = useState(false);
  const [guide, setGuide] = useState(false);
  // The browser's install offer can arrive a moment after the page opens, so check again when it does.
  useEffect(() => {
    if (!show && (installMode === 'prompt' || installMode === 'ios')) setShow(takeNudge(moment));
  }, [installMode, moment, show, takeNudge]);
  if (!show || installMode === 'installed') return null;
  return (
    <div className="install-nudge" role="note">
      <img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" width={32} height={32} />
      <p>{NUDGE_TEXT[moment]}</p>
      <div className="install-nudge-actions">
        {installMode === 'prompt'
          ? <Button size="sm" onClick={() => void install().then((ok) => { if (ok) setShow(false); })}>Install</Button>
          : <Button size="sm" onClick={() => setGuide(true)}>How to install</Button>}
        <Button variant="quiet" size="sm" onClick={() => { dismissInstall(); setShow(false); }}>Not now</Button>
      </div>
      <IosGuide open={guide} onClose={() => setGuide(false)} />
    </div>
  );
}
