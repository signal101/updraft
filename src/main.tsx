import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { TRPCProvider } from '@/providers/trpc';

// No StrictMode (react-dev.md: canvas/effect double-run).
createRoot(document.getElementById('root')!).render(
  <TRPCProvider>
    <App />
  </TRPCProvider>,
);
