'use client';

import { X } from 'lucide-react';
import { Toast as Radix } from 'radix-ui';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { cn } from '../lib/cn';

type ToastInput = { title: string; description?: string; tone?: 'ok' | 'danger' };
type ToastItem = ToastInput & { id: number; open: boolean };

const ToastContext = createContext<((toast: ToastInput) => void) | null>(null);

let nextId = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const show = useCallback((toast: ToastInput) => {
    nextId += 1;
    const item = { ...toast, id: nextId, open: true };
    setItems((current) => [...current.filter((other) => other.open), item].slice(-3));
  }, []);
  const close = (id: number) =>
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, open: false } : item)),
    );

  return (
    <ToastContext value={useMemo(() => show, [show])}>
      <Radix.Provider label="Message" swipeDirection="down" duration={6000}>
        {children}
        {items.map((item) => (
          <Radix.Root
            key={item.id}
            open={item.open}
            onOpenChange={(open) => {
              if (!open) close(item.id);
            }}
            type={item.tone === 'danger' ? 'foreground' : 'background'}
            className="dialog-panel flex items-center gap-3 rounded-panel border border-edge bg-surface py-3 pr-2 pl-4 text-ink shadow-float"
          >
            <span
              aria-hidden="true"
              className={cn(
                'size-6 shrink-0 rounded-full',
                item.tone === 'danger' ? 'bg-danger' : 'sphere',
              )}
            />
            <div className="min-w-0 flex-1">
              <Radix.Title className="font-medium">{item.title}</Radix.Title>
              {item.description ? (
                <Radix.Description className="text-[0.9375rem] text-muted">
                  {item.description}
                </Radix.Description>
              ) : null}
            </div>
            <Radix.Close
              aria-label="Close message"
              className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-line"
            >
              <X aria-hidden="true" size={18} strokeWidth={1.6} />
            </Radix.Close>
          </Radix.Root>
        ))}
        <Radix.Viewport className="fixed right-0 bottom-0 z-[60] grid w-full gap-2 p-4 sm:max-w-md" />
      </Radix.Provider>
    </ToastContext>
  );
}

export function useToast(): (toast: ToastInput) => void {
  const show = useContext(ToastContext);
  if (!show) throw new Error('useToast must be inside ToastProvider');
  return show;
}
