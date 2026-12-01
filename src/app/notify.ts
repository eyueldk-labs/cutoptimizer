// Sonner loads after the first paint; the Toaster resolves this once it is listening.
let markReady: () => void = () => {};
const ready = new Promise<void>((resolve) => {
  markReady = resolve;
});

export { markReady as toasterReady };

export function notify(kind: 'success' | 'warning' | 'error', title: string, description?: string) {
  void Promise.all([import('sonner'), ready]).then(([{ toast }]) => toast[kind](title, { id: 'action', description }));
}
