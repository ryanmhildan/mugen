import { useEffect, useMemo, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChevronRight, CircleAlert, CircleCheck } from "lucide-react";
import type { StoredEvent } from "@mugen/contracts";
import { Spinner } from "../design/components.tsx";
import { toolSummary, truncate } from "./format.ts";

export function Transcript(props: { events: StoredEvent[] | undefined; live: string; running: boolean }) {
  const { events, live, running } = props;
  const scroller = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const map = new Map<string, { output: string; isError: boolean }>();
    for (const e of events ?? []) {
      if (e.event.kind === "tool_result") map.set(e.event.toolId, e.event);
    }
    return map;
  }, [events]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [events?.length, live]);

  return (
    <div className="transcript" ref={scroller}>
      <div className="transcript-inner">
        {!events && <p className="transcript-note">Loading…</p>}
        {events?.length === 0 && !running && <p className="transcript-note">Send a message to start.</p>}
        {events?.map((e) => {
          const ev = e.event;
          switch (ev.kind) {
            case "user":
              return <div key={e.seq} className="msg-user">{ev.text}</div>;
            case "assistant":
              return (
                <div key={e.seq} className="msg-assistant prose">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{ev.text}</ReactMarkdown>
                </div>
              );
            case "tool_call": {
              const result = results.get(ev.toolId);
              return (
                <details key={e.seq} className={`tool ${result?.isError ? "tool--error" : ""}`}>
                  <summary>
                    <ChevronRight size={13} className="tool__chevron" />
                    <span className="tool__name">{ev.name}</span>
                    <span className="tool__arg">{ev.title ?? toolSummary(ev.input)}</span>
                    {!result && running && <Spinner size={10} />}
                    {result?.isError && <CircleAlert size={13} className="tool__status" />}
                  </summary>
                  <pre className="tool__body">{JSON.stringify(ev.input, null, 2)}</pre>
                  {result && <pre className="tool__body tool__out">{truncate(result.output, 4000) || "(no output)"}</pre>}
                </details>
              );
            }
            case "tool_result":
              return null;
            case "turn_end":
              return (
                <div key={e.seq} className={`turn-end ${ev.ok ? "" : "turn-end--failed"}`}>
                  {ev.ok ? <CircleCheck size={12} /> : <CircleAlert size={12} />}
                  {ev.ok ? "Done" : ev.error ?? "Failed"}
                  {ev.durationMs != null && <span>· {(ev.durationMs / 1000).toFixed(1)}s</span>}
                </div>
              );
          }
        })}
        {live && (
          <div className="msg-assistant prose">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{live}</ReactMarkdown>
          </div>
        )}
        {running && !live && (
          <div className="working">
            <Spinner size={11} /> Working…
          </div>
        )}
      </div>
    </div>
  );
}
