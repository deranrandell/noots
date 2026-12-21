import { useCallback, useEffect, useState } from 'react';

// One toast at a time: a new message replaces the current one and restarts
// the five-second timer. `action` is an optional { label, onClick } button.
export function useToast() {
  const [toast, setToast] = useState(null);

  const notify = useCallback(
    (message, error = false, action = null) => setToast({ message, error, action }),
    [],
  );
  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  return { toast, notify, dismissToast };
}
