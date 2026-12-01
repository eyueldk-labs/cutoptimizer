import { solve } from './solver.js';

self.onmessage = (event) => {
  const { problem, options } = event.data;
  try {
    const result = solve(problem, {
      ...options,
      onProgress: (p) => self.postMessage({ type: 'progress', ...p }),
    });
    self.postMessage({ type: 'done', result });
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message ?? error) });
  }
};
