import '@fontsource-variable/plus-jakarta-sans/wght.css';
import '@fontsource-variable/bricolage-grotesque/wght.css';
import { boot } from './boot';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');

// Preview builds open a size switcher first and load the app inside it (?frame=1). Live builds boot directly.
const isHarness = import.meta.env.VITE_PREVIEW === '1' && !new URLSearchParams(window.location.search).has('frame');

if (isHarness) {
  void Promise.all([import('react-dom/client'), import('./preview/Harness')]).then(([{ createRoot }, { Harness }]) => {
    createRoot(root).render(<Harness />);
  });
} else {
  boot(root);
}
