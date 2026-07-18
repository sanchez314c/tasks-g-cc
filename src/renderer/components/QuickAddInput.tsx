import { type ReactNode, useState, useCallback, useRef, useEffect } from 'react';
import type { TaskList } from '../../shared/ipc-types';

export interface QuickAddInputProps {
  lists: TaskList[];
  onSubmit: (listId: string, title: string) => void;
}

export function QuickAddInput({ lists, onSubmit }: QuickAddInputProps): ReactNode {
  const [title, setTitle] = useState('');
  const [selectedListId, setSelectedListId] = useState<string>(lists[0]?.id ?? '');
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep selectedListId in sync when lists change
  useEffect(() => {
    if (lists.length > 0 && !lists.some((l) => l.id === selectedListId)) {
      setSelectedListId(lists[0]?.id ?? '');
    }
  }, [lists, selectedListId]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleSubmit = useCallback(() => {
    const trimmed = title.trim();
    if (!trimmed || !selectedListId) return;

    onSubmit(selectedListId, trimmed);
    setTitle('');
    inputRef.current?.focus();

    const listName = lists.find((l) => l.id === selectedListId)?.title ?? 'list';
    setConfirmation(`Added to ${listName}`);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setConfirmation(null);
    }, 1000);
  }, [title, selectedListId, onSubmit, lists]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSubmit();
      }
    },
    [handleSubmit],
  );

  return (
    <div className="quick-add">
      <div className="quick-add-row">
        <input
          ref={inputRef}
          className="quick-add-input"
          type="text"
          placeholder="Add a task..."
          value={title}
          onChange={(e) => { setTitle(e.target.value); }}
          onKeyDown={handleKeyDown}
          aria-label="Quick add task"
        />
        {lists.length > 1 && (
          <select
            className="quick-add-list-select"
            value={selectedListId}
            onChange={(e) => { setSelectedListId(e.target.value); }}
            aria-label="Select list"
          >
            {lists.map((list) => (
              <option key={list.id} value={list.id}>
                {list.title}
              </option>
            ))}
          </select>
        )}
      </div>
      {confirmation !== null && (
        <span className="quick-add-confirmation" aria-live="polite">
          {confirmation}
        </span>
      )}
    </div>
  );
}
