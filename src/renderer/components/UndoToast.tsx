import { type ReactNode, useEffect, useRef, useState, useCallback } from 'react';

export interface UndoToastProps {
  taskTitle: string;
  onUndo: () => void;
  onDismiss: () => void;
  duration?: number;
}

const DEFAULT_DURATION = 5000;

export function UndoToast({ taskTitle, onUndo, onDismiss, duration }: UndoToastProps): ReactNode {
  const effectiveDuration = duration ?? DEFAULT_DURATION;
  const [exiting, setExiting] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const startDismiss = useCallback(() => {
    setExiting(true);
    // Wait for slide-out animation before calling onDismiss
    setTimeout(onDismiss, 200);
  }, [onDismiss]);

  useEffect(() => {
    timerRef.current = setTimeout(() => {
      startDismiss();
    }, effectiveDuration);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [effectiveDuration, startDismiss]);

  const handleUndo = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    onUndo();
  }, [onUndo]);

  return (
    <div
      className={`undo-toast${exiting ? ' undo-toast-exit' : ''}`}
      role="alert"
      aria-live="polite"
    >
      <span className="undo-toast-text">
        Deleted &ldquo;{taskTitle}&rdquo;
      </span>
      <button
        className="undo-toast-btn"
        onClick={handleUndo}
        type="button"
      >
        Undo
      </button>
    </div>
  );
}
