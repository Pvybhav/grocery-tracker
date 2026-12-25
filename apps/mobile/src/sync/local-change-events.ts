type LocalChangeListener = () => void;

const listeners = new Set<LocalChangeListener>();

export function notifyLocalDataChanged(): void {
  for (const listener of listeners) listener();
}

export function subscribeToLocalDataChanges(
  listener: LocalChangeListener,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
