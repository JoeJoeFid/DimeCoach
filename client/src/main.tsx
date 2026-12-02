import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
// The tall slanted letters of the team's name and the dashboard's headings.
import '@fontsource/barlow-condensed/500-italic.css';
import '@fontsource/barlow-condensed/600-italic.css';
import '@fontsource/barlow-condensed/700-italic.css';
import '@fontsource/barlow-condensed/800-italic.css';
import './styles.css';

// The small helper that lets the app open from a home screen without a connection (public/sw.js).
// It is only for the built site: while developing, the files change under it all the time.
if ('serviceWorker' in navigator && import.meta.env.PROD) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
