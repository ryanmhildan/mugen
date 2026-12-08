import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Check } from "lucide-react";
import antigravityLogo from "./marks/antigravity.svg";
import claudeLogo from "./marks/claude.svg";
import codexLogo from "./marks/codex.svg";
import type { ProviderId } from "@mugen/contracts";
import { lineDiff } from "./diff.ts";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "accent" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
  icon?: ReactNode;
};

export function Button({ variant = "secondary", size = "md", icon, className, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={cx("ui-btn", `ui-btn--${variant}`, size === "sm" && "ui-btn--sm", className)}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  size?: "sm" | "md";
  tone?: "plain" | "round" | "solid";
  pressed?: boolean;
};

export function IconButton({ label, size = "md", tone = "plain", pressed, className, children, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={cx("ui-icon-btn", size === "sm" && "ui-icon-btn--sm", tone !== "plain" && `ui-icon-btn--${tone}`, className)}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="ui-kbd">{children}</kbd>;
}

export function Badge(props: { tone?: "neutral" | "accent" | "success" | "danger"; dot?: boolean; children: ReactNode }) {
  const { tone = "neutral", dot, children } = props;
  return (
    <span className={cx("ui-badge", tone !== "neutral" && `ui-badge--${tone}`)}>
      {dot && <span className="ui-badge__dot" />}
      {children}
    </span>
  );
}

export function Switch(props: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.disabled}
      className="ui-switch"
      onClick={() => props.onChange(!props.checked)}
    />
  );
}

export function Spinner({ size = 12, label = "Working" }: { size?: number; label?: string }) {
  return <span className="ui-spinner" role="status" aria-label={label} style={{ width: size, height: size }} />;
}

export function Field(props: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="ui-field">
      <span className="ui-field__label">{props.label}</span>
      {props.children}
      {props.hint && <span className="ui-field__hint">{props.hint}</span>}
    </label>
  );
}

export function Input({ className, ...rest }: ComponentProps<"input">) {
  return <input className={cx("ui-input", className)} spellCheck={false} {...rest} />;
}

export function Segmented<T extends string>(props: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: ReactNode }[];
  label: string;
}) {
  return (
    <div className="ui-segmented" role="group" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === props.value}
          onClick={() => props.onChange(o.value)}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * A panel anchored to its trigger. Closes on Escape and on a click outside.
 * The caller owns `open`, so the trigger can be any element.
 */
export function Popover(props: {
  open: boolean;
  onClose: () => void;
  trigger: ReactNode;
  side?: "top" | "bottom";
  align?: "start" | "end";
  width?: number;
  children: ReactNode;
}) {
  const { open, onClose, side = "bottom", align = "start" } = props;
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <div className="ui-popover-anchor" ref={root}>
      {props.trigger}
      {open && (
        <div
          className={cx("ui-popover", `ui-popover--${side}`, `ui-popover--${align}`)}
          style={props.width ? { width: props.width } : undefined}
        >
          {props.children}
        </div>
      )}
    </div>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="ui-menu-label">{children}</div>;
}

export function MenuSeparator() {
  return <div className="ui-menu-sep" role="separator" />;
}

export function MenuItem(props: {
  icon?: ReactNode;
  label: ReactNode;
  hint?: ReactNode;
  selected?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={props.selected ?? false}
      className="ui-menu-item"
      onClick={props.onSelect}
    >
      {props.icon}
      <span className="ui-menu-item__label">{props.label}</span>
      {props.selected && <Check size={14} className="ui-menu-item__check" />}
      {props.hint}
    </button>
  );
}

/** The Mugen mark: one unbroken loop (無限, "without limit"). */
export function Logo({ size = 20, label }: { size?: number; label?: string }) {
  const id = useId();
  return (
    <svg
      className="ui-logo"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: "var(--mark-from)" }} />
          <stop offset="1" style={{ stopColor: "var(--mark-to)" }} />
        </linearGradient>
      </defs>
      <path
        d="M4.5 16c0-3.4 2.4-5.8 5.4-5.8 5.6 0 6.6 11.6 12.2 11.6 3 0 5.4-2.4 5.4-5.8s-2.4-5.8-5.4-5.8c-5.6 0-6.6 11.6-12.2 11.6-3 0-5.4-2.4-5.4-5.8Z"
        fill="none"
        stroke={`url(#${id})`}
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Each provider's own logo, to show which agent a model or thread uses. */
const PROVIDER_LOGOS: Record<ProviderId, string> = { claude: claudeLogo, antigravity: antigravityLogo, codex: codexLogo };
/** Logos drawn in one color (white), which the light theme inverts. */
const MONO_LOGOS = new Set<ProviderId>(["codex"]);

export function ProviderMark({ provider, size = 14 }: { provider: ProviderId; size?: number }) {
  return (
    <span className="ui-provider" aria-hidden>
      <img
        src={PROVIDER_LOGOS[provider]}
        width={size}
        height={size}
        alt=""
        draggable={false}
        data-mono={MONO_LOGOS.has(provider) ? "" : undefined}
      />
    </span>
  );
}

/** A file change as removed and added lines. `oldText` null means a new file. */
export function DiffView(props: { path: string; oldText: string | null; newText: string; maxLines?: number }) {
  const lines = lineDiff(props.oldText, props.newText);
  const max = props.maxLines ?? 400;
  const added = lines.filter((l) => l.type === "add").length;
  const removed = lines.filter((l) => l.type === "del").length;
  return (
    <div className="ui-diff">
      <div className="ui-diff__head">
        <span className="ui-diff__path">{props.path}</span>
        <span className="ui-diff__stat ui-diff__stat--add">+{added}</span>
        <span className="ui-diff__stat ui-diff__stat--del">−{removed}</span>
      </div>
      <pre className="ui-diff__body">
        {lines.slice(0, max).map((l, i) => (
          <div key={i} className={`ui-diff__line ui-diff__line--${l.type}`}>
            <span className="ui-diff__sign" aria-hidden>{l.type === "add" ? "+" : l.type === "del" ? "−" : " "}</span>
            {l.text || " "}
          </div>
        ))}
        {lines.length > max && <div className="ui-diff__more">… {lines.length - max} more lines</div>}
      </pre>
    </div>
  );
}

/**
 * Snow falling behind the content of its container (position it relative).
 * The flakes take their color from --snow. Draws nothing when the system asks
 * for reduced motion, and stops while the window is hidden.
 */
export function Snowfall({ density = 1 }: { density?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    type Flake = { x: number; y: number; r: number; speed: number; sway: number; phase: number };
    let flakes: Flake[] = [];
    let width = 0;
    let height = 0;
    let color = "";
    const make = (anywhere: boolean): Flake => {
      const r = 0.6 + Math.random() ** 2 * 1.9;
      return {
        x: Math.random() * width,
        y: anywhere ? Math.random() * height : -4,
        r,
        // Bigger flakes are nearer, so they fall faster.
        speed: 12 + r * 14 + Math.random() * 10,
        sway: 6 + Math.random() * 14,
        phase: Math.random() * Math.PI * 2,
      };
    };
    const resize = () => {
      const ratio = window.devicePixelRatio || 1;
      width = el.clientWidth;
      height = el.clientHeight;
      el.width = Math.round(width * ratio);
      el.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      color = getComputedStyle(el).getPropertyValue("--snow").trim() || "white";
      const count = Math.min(220, Math.round(((width * height) / 9000) * density));
      flakes = Array.from({ length: count }, () => make(true));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    // The theme can change while it snows.
    const themes = new MutationObserver(() => {
      color = getComputedStyle(el).getPropertyValue("--snow").trim() || "white";
    });
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    let frame = 0;
    let last = performance.now();
    const draw = (now: number) => {
      // Long gaps (a hidden window) don't make the snow jump.
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = color;
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i]!;
        f.y += f.speed * dt;
        f.phase += dt * 0.8;
        const x = f.x + Math.sin(f.phase) * f.sway;
        if (f.y - f.r > height) flakes[i] = make(false);
        ctx.globalAlpha = 0.35 + f.r / 4;
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      themes.disconnect();
    };
  }, [density]);

  return <canvas ref={canvas} className="ui-snowfall" aria-hidden />;
}
