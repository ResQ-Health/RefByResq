import type { Preview } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router-dom';
import '@fontsource-variable/plus-jakarta-sans/wght.css';
import '@fontsource-variable/bricolage-grotesque/wght.css';
import '../src/styles/tokens.css';
import '../src/styles/base.css';
import '../src/ui/ui.css';
import '../src/shell/shell.css';
import { ToastProvider } from '../src/ui/components';

const preview: Preview = {
  globalTypes: {
    theme: {
      description: 'Theme',
      toolbar: { title: 'Theme', icon: 'mirror', items: ['light', 'dark'], dynamicTitle: true },
    },
  },
  initialGlobals: { theme: 'light' },
  decorators: [
    (Story, ctx) => {
      document.documentElement.setAttribute('data-theme', ctx.globals.theme as string);
      return (
        <MemoryRouter>
          <ToastProvider>
            <div style={{ background: 'var(--bg)', padding: 24, minHeight: '100vh' }}><Story /></div>
          </ToastProvider>
        </MemoryRouter>
      );
    },
  ],
  parameters: { layout: 'fullscreen', controls: { expanded: true } },
};
export default preview;
