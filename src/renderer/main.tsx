import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { EditorBootstrap } from './EditorBootstrap';
import { EditorErrorBoundary } from './EditorErrorBoundary';
import './styles.css';
import './compact-layout.css';
import './studio.css';
import './light.css';
import './forced-colors.css';

const root = document.getElementById('root');
if (!root) throw new Error('AIMuse renderer root is missing.');

createRoot(root).render(
  <StrictMode>
    <EditorErrorBoundary><EditorBootstrap /></EditorErrorBoundary>
  </StrictMode>,
);
