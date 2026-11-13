export type SidebarSession = {
  query: string;
  selectedResult: string | null;
  focusSignal: number;
  navigationSignal: number;
  positions: Record<"tree" | "list" | "search" | "outline", number>;
  visiblePosition: { noteId: string; position: number } | null;
};

// Session-only state: no search text is persisted to disk. Hidden sidebars may
// unmount without losing intent, while each workspace retains its own context.
export function sidebarSession(sessions: Map<string, SidebarSession>, workspace: string | null) {
  const key = workspace ?? "";
  let session = sessions.get(key);
  if (!session) session = { query: "", selectedResult: null, focusSignal: 0, navigationSignal: 0, positions: { tree: 0, list: 0, search: 0, outline: 0 }, visiblePosition: null };
  sessions.delete(key);
  sessions.set(key, session);
  if (sessions.size > 12) sessions.delete(sessions.keys().next().value!);
  return session;
}
