import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import type { ClaudeSessionInfo, ClientMessage } from "@mugen/contracts";
import { Button, ProviderMark, Spinner } from "../design/components.tsx";
import { folderName, initials, relativeTime } from "./format.ts";

const size = (bytes: number) =>
  bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;

/** Lists Claude Code sessions on this computer and copies one into Mugen. */
export function ImportScreen(props: {
  sessions: ClaudeSessionInfo[] | null;
  send: (msg: ClientMessage) => void;
  onOpen: (threadId: string) => void;
  topBar: ReactNode;
}) {
  const { sessions, send } = props;
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    send({ t: "import.list" });
  }, [send]);

  // The server answers an import with thread.created, which opens the thread.
  useEffect(() => {
    if (busy && sessions?.some((s) => s.id === busy && s.threadId)) setBusy(null);
  }, [sessions, busy]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = sessions ?? [];
    return q ? list.filter((s) => s.title.toLowerCase().includes(q) || s.cwd.toLowerCase().includes(q)) : list;
  }, [sessions, query]);

  return (
    <section className="screen">
      {props.topBar}
      <div className="import">
        <header className="import__head">
          <h1>
            <ProviderMark provider="claude" size={18} /> Import from Claude Code
          </h1>
          <p>
            Sessions from Claude Code on this computer. Importing copies the conversation into a Mugen thread. Your
            next message there continues it as a new branch, so the original session stays as it was.
          </p>
        </header>

        <div className="import__search">
          <Search size={15} aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by title or folder"
            aria-label="Search sessions"
            autoFocus
          />
          {sessions && <span className="import__count">{shown.length}</span>}
        </div>

        {!sessions && (
          <p className="import__note">
            <Spinner /> Looking for sessions…
          </p>
        )}
        {sessions?.length === 0 && (
          <p className="import__note">No Claude Code sessions were found in ~/.claude/projects.</p>
        )}

        <ul className="import__list">
          {shown.map((s) => {
            const project = folderName(s.cwd);
            return (
              <li key={s.id} className="import-row">
                <span className="thread-row__tag" aria-hidden>
                  {initials(project)}
                </span>
                <span className="import-row__text">
                  <span className="import-row__title">{s.title}</span>
                  <span className="import-row__meta" title={s.cwd}>
                    {project} · {relativeTime(s.updatedAt)} · {size(s.sizeBytes)}
                  </span>
                </span>
                {s.threadId ? (
                  <Button size="sm" variant="ghost" onClick={() => props.onOpen(s.threadId!)}>
                    Open
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => {
                      setBusy(s.id);
                      send({ t: "import.claude", sessionId: s.id });
                    }}
                  >
                    {busy === s.id ? <><Spinner size={10} /> Importing…</> : "Import"}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
