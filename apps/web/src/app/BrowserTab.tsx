import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, Globe, RotateCw } from "lucide-react";
import { IconButton, Input } from "../design/components.tsx";
import { normalizeUrl } from "./urls.ts";

// A browser beside the chat, mostly for the app an agent is building. In the
// desktop app it is Electron's <webview> (its own session, no access to
// Mugen); in a browser tab it falls back to an iframe, which many sites
// refuse but local dev servers allow.

/** Electron's webview element: only what the tab uses. */
interface WebviewElement extends HTMLElement {
  src: string;
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
  reload(): void;
  getURL(): string;
}

const desktop = () => typeof window !== "undefined" && !!window.mugenDesktop;

export default function BrowserTab(props: {
  url: string | null;
  /** An address typed in the bar (the tab keeps it); the page's own navigation stays in the view. */
  onUrl: (url: string) => void;
  /** The page's title, for the tab. */
  onTitle: (title: string) => void;
}) {
  const [address, setAddress] = useState(props.url ?? "");
  const [nav, setNav] = useState({ back: false, forward: false });
  const view = useRef<WebviewElement | null>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const url = props.url;

  const onTitle = useRef(props.onTitle);
  onTitle.current = props.onTitle;

  useEffect(() => setAddress(url ?? ""), [url]);

  // Follow the webview's own navigation (links, redirects) in the address bar.
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const update = () => {
      setNav({ back: el.canGoBack(), forward: el.canGoForward() });
      setAddress(el.getURL());
    };
    const title = (e: Event) => onTitle.current((e as Event & { title: string }).title);
    el.addEventListener("did-navigate", update);
    el.addEventListener("did-navigate-in-page", update);
    el.addEventListener("page-title-updated", title);
    return () => {
      el.removeEventListener("did-navigate", update);
      el.removeEventListener("did-navigate-in-page", update);
      el.removeEventListener("page-title-updated", title);
    };
  }, [url]);

  const go = (e: FormEvent) => {
    e.preventDefault();
    const next = normalizeUrl(address);
    if (next) props.onUrl(next);
  };

  const reload = () => {
    if (view.current) view.current.reload();
    else if (frame.current && url) frame.current.src = url;
  };

  return (
    <div className="browser">
      <form className="browser__bar" onSubmit={go}>
        {desktop() && (
          <>
            <IconButton label="Back" size="sm" disabled={!nav.back} onClick={() => view.current?.goBack()}>
              <ArrowLeft size={14} />
            </IconButton>
            <IconButton label="Forward" size="sm" disabled={!nav.forward} onClick={() => view.current?.goForward()}>
              <ArrowRight size={14} />
            </IconButton>
          </>
        )}
        <IconButton label="Reload" size="sm" disabled={!url} onClick={reload}>
          <RotateCw size={14} />
        </IconButton>
        <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="localhost:3000 or an address" aria-label="Address" />
        <IconButton label="Open in your browser" size="sm" disabled={!url} onClick={() => url && window.open(url, "_blank", "noopener")}>
          <ExternalLink size={14} />
        </IconButton>
      </form>
      {!url ? (
        <div className="browser__empty">
          <Globe size={22} />
          <p>Type an address, or start a dev server in the Terminal: its local address shows up here to open.</p>
        </div>
      ) : desktop() ? (
        // allowpopups lets a page's new windows reach main.ts, which opens them
        // here. React writes it only as a string on this element.
        <webview ref={view as never} className="browser__view" src={url} partition="persist:mugen-browser" {...{ allowpopups: "" as unknown as boolean }} />
      ) : (
        <>
          <iframe
            ref={frame}
            onLoad={() => {
              try {
                // Readable only for pages of Mugen's own origin; others keep the host as the name.
                const title = frame.current?.contentDocument?.title;
                if (title) onTitle.current(title);
              } catch {
                // Another origin.
              }
            }}
            className="browser__view"
            src={url}
            title="Browser"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
          />
          <p className="browser__hint">Outside the desktop app this is a frame: sites that refuse frames stay blank. Open them in your browser instead.</p>
        </>
      )}
    </div>
  );
}
