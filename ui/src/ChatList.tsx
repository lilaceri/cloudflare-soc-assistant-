import type { ChatSummary } from "./api";

/** The shared list of chats, with a search box. */
export function ChatList({
  chats,
  search,
  current,
  onSearch,
  onOpen,
  onArchive,
}: {
  chats: ChatSummary[];
  search: string;
  current?: string;
  onSearch: (words: string) => void;
  onOpen: (id: string) => void;
  onArchive: (id: string) => void;
}) {
  return (
    <nav className="chat-list" aria-label="Chats">
      <h2>Chats</h2>
      <input
        type="search"
        aria-label="Search chats"
        placeholder="Search chats"
        value={search}
        onChange={(event) => onSearch(event.target.value)}
      />
      {!chats.length && <p>{search ? "No chats match." : "No chats yet."}</p>}
      <ul>
        {chats.map(({ id, title, owner, updated_at, mine, excerpt }) => (
          <li key={id} aria-current={id === current}>
            <button type="button" className="link" onClick={() => onOpen(id)}>
              {title}
            </button>
            {excerpt && <small>{excerpt}</small>}
            <small>{`${owner}, ${new Date(updated_at).toLocaleDateString([], { dateStyle: "medium" })}`}</small>
            {mine && (
              <button type="button" className="archive" onClick={() => onArchive(id)}>
                Archive
              </button>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
