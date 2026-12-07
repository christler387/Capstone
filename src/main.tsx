import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import '@fontsource/montserrat/400.css';
import '@fontsource/montserrat/500.css';
import '@fontsource/montserrat/600.css';
import '@fontsource/montserrat/700.css';
import '@fontsource/montserrat/800.css';
import './vendor/boxicons.css';
import './style.css';
import { registerWebMcpTools } from './webmcp';

registerWebMcpTools();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
// The app has started: the start-up fallback and its one-time reload flag are no longer needed.
document.body.setAttribute('data-app-ready', '');
sessionStorage.removeItem('skyrun-reloaded');
