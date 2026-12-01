import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/App';
import { startHighlight } from '@/app/highlight';
import { actions, store } from '@/app/store';
import { TooltipProvider } from '@/components/ui/tooltip';
import '@/index.css';

const Toaster = lazy(() => import('@/components/ui/sonner'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider delayDuration={400}>
      <App />
      <Suspense fallback={null}>
        <Toaster position="bottom-right" mobileOffset={{ bottom: 64 }} />
      </Suspense>
    </TooltipProvider>
  </StrictMode>,
);

window.addEventListener('hashchange', actions.loadShared);
store.start();
startHighlight();
