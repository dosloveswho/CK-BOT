"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { X } from "lucide-react";

export type ToastVariant = "success" | "error" | "info";

interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

interface ToastContextValue {
  showToast: (message: string, variant?: ToastVariant) => void;
  dismissToast: (id: string) => void;
}

const DEFAULT_TOAST_CONTEXT: ToastContextValue = {
  showToast: () => {},
  dismissToast: () => {},
};

const ToastContext = createContext<ToastContextValue>(DEFAULT_TOAST_CONTEXT);

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}

const AUTO_DISMISS_MS = 4000;
const MAX_TOASTS = 4;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const counterRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    const existingTimer = timersRef.current.get(id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, variant: ToastVariant = "info") => {
      const cleaned = message.trim();
      if (!cleaned) return;

      counterRef.current += 1;
      const id = `toast-${Date.now()}-${counterRef.current}`;

      setToasts((prev) => {
        const next = [...prev, { id, message: cleaned, variant }];
        if (next.length > MAX_TOASTS) {
          const evicted = next.shift();
          if (evicted) {
            const oldTimer = timersRef.current.get(evicted.id);
            if (oldTimer !== undefined) {
              window.clearTimeout(oldTimer);
              timersRef.current.delete(evicted.id);
            }
          }
        }
        return next;
      });

      if (variant !== "error") {
        const timer = window.setTimeout(() => {
          timersRef.current.delete(id);
          setToasts((prev) => prev.filter((item) => item.id !== id));
        }, AUTO_DISMISS_MS);
        timersRef.current.set(id, timer);
      }
    },
    [],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const value = useMemo(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}

      {toasts.length > 0 ? (
        <div
          aria-live="polite"
          aria-label="Notifications"
          className="pointer-events-none fixed inset-x-4 top-[max(1rem,env(safe-area-inset-top))] z-[70] flex flex-col items-center gap-2 sm:inset-x-auto sm:bottom-[max(1.25rem,env(safe-area-inset-bottom))] sm:right-5 sm:top-auto sm:w-full sm:max-w-sm sm:items-end"
        >
          {toasts.map((toast) => {
            const isError = toast.variant === "error";
            const accentClass = isError
              ? "border-l-[#9e3535]"
              : toast.variant === "success"
                ? "border-l-[#8d9968]"
                : "border-l-[#c4a35a]";

            return (
              <div
                key={toast.id}
                role={isError ? "alert" : "status"}
                className={`pointer-events-auto flex w-full items-start gap-3 rounded-[2px] border border-[#2c2b28] border-l-2 ${accentClass} bg-[#181816] px-3.5 py-3 text-xs leading-relaxed text-[#ece8df]`}
              >
                <span className="min-w-0 flex-1 break-words">{toast.message}</span>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="Dismiss notification"
                  className="-mr-1 -mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] text-[#8f8a7f] transition-colors hover:bg-[#1e1e1b] hover:text-[#ece8df]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
    </ToastContext.Provider>
  );
}
