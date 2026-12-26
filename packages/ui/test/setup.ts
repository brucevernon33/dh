import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(cleanup);

export const resizeCallbacks = new Set<() => void>();

// jsdom has no layout, thus it has no ResizeObserver.
globalThis.ResizeObserver = class {
  #callback: () => void;
  constructor(callback: ResizeObserverCallback) {
    this.#callback = () => callback([], this as unknown as ResizeObserver);
  }
  observe() {
    resizeCallbacks.add(this.#callback);
  }
  unobserve() {}
  disconnect() {
    resizeCallbacks.delete(this.#callback);
  }
};
