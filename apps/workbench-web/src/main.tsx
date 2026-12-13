import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { WorkbenchWebApp } from './App';

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <React.StrictMode>
      <WorkbenchWebApp />
    </React.StrictMode>,
  );
}
