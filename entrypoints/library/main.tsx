import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
import { LibraryApp } from './LibraryApp';

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Missing #root element in library/index.html');
}

createRoot(rootEl).render(
  <StrictMode>
    <LibraryApp />
  </StrictMode>,
);
