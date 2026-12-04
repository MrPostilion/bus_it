'use client';
import { Toaster as SonnerToaster, toast } from 'sonner';

/** Mount once near the root. Toasts are announced politely to assistive tech by sonner. */
export function Toaster() {
  return (
    <SonnerToaster
      position="top-right"
      closeButton
      toastOptions={{
        classNames: {
          toast: 'border border-border bg-white text-foreground shadow-lg',
          description: 'text-muted-foreground',
        },
      }}
    />
  );
}

export { toast };
