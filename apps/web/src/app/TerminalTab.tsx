import { useEffect, useRef, useState } from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Globe, RotateCcw, X } from "lucide-react";
import type { ClientMessage } from "@mugen/contracts";
import { Button, IconButton } from "../design/components.tsx";
import type { Listen } from "../useMugen.ts";
import { localUrls } from "./urls.ts";

// The thread's shell, running on the server. Leaving the thread or the page
// leaves the shell running; coming back replays its recent output.

/** The xterm colors, from the tokens of the current theme. */
function themeFromTokens(): ITheme {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    background: v("--bg-panel"),
    foreground: v("--text"),
    cursor: v("--text"),
    cursorAccent: v("--bg-panel"),
    selectionBackground: v("--code-selection"),
    black: v("--term-black"),
    red: v("--term-red"),
    green: v("--term-green"),
    yellow: v("--term-yellow"),
    blue: v("--term-blue"),
    magenta: v("--term-magenta"),
    cyan: v("--term-cyan"),
    white: v("--term-white"),
    brightBlack: v("--term-bright-black"),
    brightRed: v("--term-red"),
    brightGreen: v("--term-green"),
    brightYellow: v("--term-yellow"),
    brightBlue: v("--term-blue"),
    brightMagenta: v("--term-magenta"),
    brightCyan: v("--term-cyan"),
    brightWhite: v("--term-bright-white"),
  };
}

export default function TerminalTab(props: {
  terminalId: string;
  cwd: string;
  active: boolean;
  send: (msg: ClientMessage) => void;
  listen: Listen;
  /** Opens an address the shell printed in a browser tab. */
  onOpenUrl: (url: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  // A new run of the shell after it exited (or the user closed it).
  const [run, setRun] = useState(0);
  const [ended, setEnded] = useState<{ code: number | null; error?: string } | null>(null);
  const { terminalId, cwd, send, listen } = props;
  // The last local address the shell printed (a dev server's), offered for the browser.
  const [found, setFound] = useState<string | null>(null);

  useEffect(() => {
    if (!host.current) return;
    const t = new Terminal({
      fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim(),
      fontSize: 13,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      theme: themeFromTokens(),
    });
    const f = new FitAddon();
    t.loadAddon(f);
    // Let Mugen's side-panel shortcuts pass through instead of sending control bytes to the shell.
    t.attachCustomKeyEventHandler((e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (e.code === "Backquote") return false;
        if (e.shiftKey && e.key.toLowerCase() === "f") return false;
      }
      return true;
    });
    t.open(host.current);
    term.current = t;
    fit.current = f;
    try {
      f.fit();
    } catch {
      // Hidden: fitted when it shows.
    }

    const attachId = crypto.randomUUID();
    const stop = listen((msg) => {
      if ((msg.t !== "terminal.output" && msg.t !== "terminal.exit") || msg.terminalId !== terminalId) return;
      if (msg.t === "terminal.output") {
        if (msg.replayFor && msg.replayFor !== attachId) return;
        t.write(msg.data);
        const urls = localUrls(msg.data);
        if (urls.length) setFound(urls.at(-1)!);
      } else if (msg.t === "terminal.exit") {
        setEnded({ code: msg.code, ...(msg.error ? { error: msg.error } : {}) });
      }
    });
    const input = t.onData((data) => send({ t: "terminal.input", terminalId, data }));
    const resized = t.onResize(({ cols, rows }) => send({ t: "terminal.resize", terminalId, cols, rows }));
    send({ t: "terminal.open", terminalId, attachId, cwd, cols: t.cols, rows: t.rows });

    // The theme follows the app's (light/dark, style).
    const retheme = new MutationObserver(() => (t.options.theme = themeFromTokens()));
    retheme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-style", "data-accent"] });
    const observer = new ResizeObserver(() => {
      if (host.current?.offsetParent) {
        try {
          f.fit();
        } catch {
          // Not laid out yet.
        }
      }
    });
    observer.observe(host.current);

    return () => {
      stop();
      input.dispose();
      resized.dispose();
      retheme.disconnect();
      observer.disconnect();
      t.dispose();
      term.current = null;
    };
  }, [terminalId, cwd, send, listen, run]);

  useEffect(() => {
    if (props.active) {
      try {
        fit.current?.fit();
      } catch {
        // Not laid out yet.
      }
      term.current?.focus();
    }
  }, [props.active]);

  return (
    <div className="term">
      <div className="term__bar">
        <span className="term__cwd" title={cwd}>
          {cwd}
        </span>
        <span className="spacer" />
        {ended ? (
          <Button
            size="sm"
            icon={<RotateCcw size={13} />}
            onClick={() => {
              setEnded(null);
              setRun((n) => n + 1);
            }}
          >
            Restart
          </Button>
        ) : (
          <IconButton label="End this shell" size="sm" onClick={() => send({ t: "terminal.close", terminalId })}>
            <X size={14} />
          </IconButton>
        )}
      </div>
      {found && (
        <div className="term__found">
          <Globe size={13} />
          <span className="term__found-url">{found}</span>
          <Button size="sm" onClick={() => props.onOpenUrl(found)}>
            Open in Browser
          </Button>
          <IconButton label="Dismiss" size="sm" onClick={() => setFound(null)}>
            <X size={13} />
          </IconButton>
        </div>
      )}
      {ended && (
        <p className="term__note">
          {ended.error ?? (ended.code === null ? "The shell ended." : `The shell ended (exit code ${ended.code}).`)}
        </p>
      )}
      <div className="term__screen" ref={host} />
    </div>
  );
}
