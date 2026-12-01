import { announce, focusLater } from '@/app/announce';
import { ThemeMenu } from '@/components/theme-menu';
import { actions, useApp } from '@/app/store';
import { JobPanel } from '@/components/job-panel';
import { ResultPane } from '@/components/result-pane';
import { Segmented } from '@/components/segmented';
import { Button } from '@/components/ui/button';
import type { Units } from '@/lib/model.js';

function Logo() {
  return (
    <svg className="size-[26px] flex-none" viewBox="0 0 32 32" aria-hidden="true">
      <rect x="3" y="7" width="26" height="18" rx="2" className="fill-primary" />
      <path d="M14 7v18M14 16h15" className="fill-none stroke-primary-foreground" strokeWidth="2" />
    </svg>
  );
}

function AppBar() {
  const units = useApp((s) => s.job.settings.units);
  const canUndo = useApp((s) => s.undo !== null);
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b bg-card px-4 py-2">
      <div className="flex items-center gap-2.5">
        <Logo />
        <h1 className="text-base font-bold tracking-[-0.01em] whitespace-nowrap">Cut Optimizer</h1>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1 max-[479px]:w-full max-[479px]:justify-between max-[399px]:gap-0 max-[399px]:[&>button]:px-2">
        <Segmented<Units>
          aria-label="Units"
          className="mr-1.5 max-[479px]:mr-auto"
          value={units}
          onValueChange={actions.setUnits}
          options={[{ value: 'mm', label: 'mm' }, { value: 'cm', label: 'cm' }, { value: 'in', label: 'in' }]}
        />
        <Button
          variant="ghost"
          onClick={() => {
            actions.loadExample();
            announce('Example loaded');
          }}
        >
          Example
        </Button>
        {canUndo ? (
          <Button
            variant="ghost"
            onClick={() => {
              actions.undoClear();
              announce('Restored');
            }}
          >
            Undo clear
          </Button>
        ) : (
          <Button
            variant="ghost"
            onClick={() => {
              focusLater(`part-${actions.clear()}-name`);
              announce('Cleared. Press Undo clear to bring everything back.');
            }}
          >
            Clear
          </Button>
        )}
        <ThemeMenu />
      </div>
    </header>
  );
}

export function App() {
  return (
    <div className="app-shell">
      <a href="#results" className="absolute -top-12 left-2 z-10 rounded-md bg-primary px-3 py-2 text-primary-foreground focus:top-2">Skip to result</a>
      <AppBar />
      <main className="app">
        <JobPanel />
        <ResultPane />
      </main>
      <p id="announcer" className="sr-only" aria-live="polite" />
    </div>
  );
}
