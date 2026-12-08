import { Hand } from "lucide-react";
import type { ClientMessage, Thread } from "@mugen/contracts";
import { Button, DiffView } from "../design/components.tsx";

/** The agent's oldest open question, with Allow and Deny. */
export function PermissionCard(props: { thread: Thread; send: (msg: ClientMessage) => void; relative: (text: string) => string }) {
  const { thread, send } = props;
  const request = thread.waiting[0];
  if (!request) return null;
  const more = thread.waiting.length - 1;
  const answer = (allow: boolean) =>
    send({ t: "permission.answer", threadId: thread.id, requestId: request.id, allow });

  return (
    <div className="review-card permission-card" role="alertdialog" aria-label="Permission request">
      <div className="review-card__head">
        <Hand size={18} />
        <div>
          <h2>{props.relative(request.title)}</h2>
          {request.detail && request.detail !== request.title && <p>{props.relative(request.detail)}</p>}
          {more > 0 && <p>{more} more waiting after this one.</p>}
        </div>
      </div>
      {request.command && (
        <pre className="tool__body tool__cmd">
          <span className="tool__prompt">$ </span>
          {request.command}
        </pre>
      )}
      {request.diffs?.map((d, i) => (
        <DiffView key={i} path={props.relative(d.path)} oldText={d.oldText} newText={d.newText} maxLines={60} />
      ))}
      <div className="review-card__actions">
        <span className="spacer" />
        {/* Deny comes first and there is no one-key approve. */}
        <Button size="sm" variant="secondary" autoFocus onClick={() => answer(false)}>
          Deny
        </Button>
        <Button size="sm" variant="primary" onClick={() => answer(true)}>
          Allow
        </Button>
      </div>
    </div>
  );
}
