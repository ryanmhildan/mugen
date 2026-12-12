import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Check, SquareTerminal } from "lucide-react";
import antigravityLogo from "./marks/antigravity.svg";
import claudeLogo from "./marks/claude.svg";
import codexLogo from "./marks/codex.svg";
import grokLogo from "./marks/grok.svg";
import kiroLogo from "./marks/kiro.svg";
import museLogo from "./marks/muse.svg";
import opencodeLogo from "./marks/opencode.svg";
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
const PROVIDER_LOGOS: Partial<Record<ProviderId, string>> = {
  claude: claudeLogo,
  antigravity: antigravityLogo,
  codex: codexLogo,
  opencode: opencodeLogo,
  kiro: kiroLogo,
  grok: grokLogo,
  muse: museLogo,
};
/** Logos drawn in one color (white), which the light theme inverts. */
const MONO_LOGOS = new Set<ProviderId>(["codex", "opencode", "grok"]);

export function ProviderMark({ provider, size = 14 }: { provider: ProviderId; size?: number }) {
  const logo = PROVIDER_LOGOS[provider];
  // Agents without a logo here get a plain terminal glyph.
  if (!logo) {
    return (
      <span className="ui-provider ui-provider--plain" aria-hidden>
        <SquareTerminal size={size} />
      </span>
    );
  }
  return (
    <span className="ui-provider" aria-hidden>
      <img
        src={logo}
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
export function DiffView(props: {
  path: string;
  oldText: string | null;
  newText: string;
  maxLines?: number;
  /** Makes the path a link, e.g. to open the file. */
  onOpen?: () => void;
}) {
  const lines = lineDiff(props.oldText, props.newText);
  const max = props.maxLines ?? 400;
  const added = lines.filter((l) => l.type === "add").length;
  const removed = lines.filter((l) => l.type === "del").length;
  return (
    <div className="ui-diff">
      <div className="ui-diff__head">
        {props.onOpen ? (
          <button type="button" className="ui-diff__path ui-diff__path--link" title={`Open ${props.path}`} onClick={props.onOpen}>
            {props.path}
          </button>
        ) : (
          <span className="ui-diff__path">{props.path}</span>
        )}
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

/** A small seeded random, so a texture comes out the same on every redraw. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A length custom property in px, read from an element's computed style. */
function cssPx(style: CSSStyleDeclaration, name: string) {
  const value = parseFloat(style.getPropertyValue(name));
  return Number.isFinite(value) ? value : 0;
}

/**
 * Snow falling in its own box (place it with a class). With `pile`, flakes
 * land on a rounded edge `--snow-corner` px above the bottom of the box (the
 * top of what the box sits on, with corners of that radius) and lie there as a
 * thin drift. The drift stays on the flat part and thins out where the corners
 * curve down, and it slowly settles so it never grows past a few pixels.
 * Colors come from --snow, --snow-pile and --snow-pile-edge. Draws nothing
 * when the system asks for reduced motion.
 */
export function Snowfall({ density = 1, pile = false, className }: { density?: number; pile?: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    type Flake = { x: number; y: number; r: number; speed: number; sway: number; phase: number };
    const COLUMN = 2;
    const MAX_PILE = 6;
    let flakes: Flake[] = [];
    let drift = new Float32Array(0);
    let room = new Float32Array(0);
    let surface = new Float32Array(0);
    let width = 0;
    let height = 0;
    let corner = 0;
    let flakeColor = "";
    let pileColor = "";
    let pileEdge = "";

    const readColors = () => {
      const style = getComputedStyle(el);
      flakeColor = style.getPropertyValue("--snow").trim() || "white";
      pileColor = style.getPropertyValue("--snow-pile").trim() || "white";
      pileEdge = style.getPropertyValue("--snow-pile-edge").trim() || "transparent";
    };
    const make = (anywhere: boolean): Flake => {
      const r = 0.6 + Math.random() ** 2 * 1.8;
      return {
        x: Math.random() * width,
        y: anywhere ? Math.random() * (height - corner) : -4,
        r,
        // Bigger flakes are nearer, so they fall faster.
        speed: 14 + r * 12 + Math.random() * 10,
        sway: 4 + Math.random() * 10,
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
      readColors();
      corner = pile ? Math.min(cssPx(getComputedStyle(el), "--snow-corner"), width / 2, height) : 0;
      const count = Math.min(220, Math.round(((width * (height - corner)) / 3500) * density));
      flakes = Array.from({ length: count }, () => make(true));

      const columns = Math.ceil(width / COLUMN) + 1;
      const old = drift;
      drift = new Float32Array(columns);
      room = new Float32Array(columns);
      surface = new Float32Array(columns);
      for (let i = 0; i < columns; i++) {
        const x = Math.min(width, i * COLUMN);
        // How far into a rounded corner this column is: 0 on the flat top, 1 at the side.
        const inside = corner > 0 ? Math.max(0, corner - x, x - (width - corner)) / corner : 0;
        const dx = inside * corner;
        surface[i] = height - corner + (corner - Math.sqrt(corner * corner - dx * dx));
        // Snow holds on the flat top and only a little way down the curve.
        room[i] = MAX_PILE * Math.sqrt(Math.max(0, 1 - (inside / 0.5) ** 2));
        // A light cover to start with, so the drift is there from the first frame.
        const start = room[i]! * (0.7 + 0.12 * Math.sin(i * 0.21) * Math.sin(i * 0.047));
        drift[i] = Math.min(room[i]!, old[i] ?? start);
      }
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    // The theme can change while it snows.
    const themes = new MutationObserver(readColors);
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-style"] });

    const land = (x: number, r: number) => {
      const center = Math.round(x / COLUMN);
      for (let d = -4; d <= 4; d++) {
        const i = center + d;
        if (i < 0 || i >= drift.length) continue;
        drift[i] = Math.min(room[i]!, drift[i]! + r * 0.5 * Math.exp(-(d * d) / 6));
      }
    };
    const groundAt = (x: number) => {
      if (!pile) return height + 8;
      const i = Math.round(x / COLUMN);
      return (surface[i] ?? height) - (drift[i] ?? 0);
    };

    let frame = 0;
    let last = performance.now();
    const draw = (now: number) => {
      // Long gaps (a hidden window) don't make the snow jump.
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, width, height);

      ctx.fillStyle = flakeColor;
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i]!;
        f.y += f.speed * dt;
        f.phase += dt * 0.8;
        const x = Math.min(width, Math.max(0, f.x + Math.sin(f.phase) * f.sway));
        if (f.y + f.r >= groundAt(x)) {
          if (pile) land(x, f.r);
          flakes[i] = make(false);
          continue;
        }
        // Fade in at the top, so flakes don't pop out of an edge.
        ctx.globalAlpha = Math.min(1, f.y / 24) * (0.35 + f.r / 4);
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (pile && drift.length > 1) {
        // Settle: the drift smooths out and slowly sinks, so it stays a thin rim.
        const next = new Float32Array(drift.length);
        for (let i = 0; i < drift.length; i++) {
          const left = drift[i - 1] ?? drift[i]!;
          const right = drift[i + 1] ?? drift[i]!;
          next[i] = Math.min(room[i]!, Math.max(0, drift[i]! * 0.96 + (left + right) * 0.02 - dt * 0.08));
        }
        drift = next;
        const at = (i: number) => Math.min(width, i * COLUMN);
        ctx.globalAlpha = 1;
        ctx.beginPath();
        // The top of the drift, then back along the edge it lies on.
        for (let i = 0; i < drift.length; i++) ctx.lineTo(at(i), surface[i]! - drift[i]!);
        for (let i = drift.length - 1; i >= 0; i--) ctx.lineTo(at(i), surface[i]! + 1);
        ctx.closePath();
        ctx.fillStyle = pileColor;
        ctx.fill();
        ctx.beginPath();
        for (let i = 0; i < drift.length; i++) {
          if (drift[i]! > 0.4) ctx.lineTo(at(i), surface[i]! - drift[i]!);
          else ctx.moveTo(at(i), surface[i]!);
        }
        ctx.strokeStyle = pileEdge;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      themes.disconnect();
    };
  }, [density, pile]);

  return <canvas ref={canvas} className={className ? `ui-snowfall ${className}` : "ui-snowfall"} aria-hidden />;
}

/**
 * Frost on a surface: a still texture of ice speckles and fine crystals that
 * grow in from the right edge and the right part of the top edge, with a
 * little rime in the bottom-left corner. It fills its parent (which needs
 * `position: relative` and, to keep the frost under the content,
 * `isolation: isolate`). Color from --frost-crystal. It never moves, so it
 * also draws when the system asks for reduced motion.
 */
export function Frost({ className }: { className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;

    const paint = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = el.clientWidth;
      const height = el.clientHeight;
      el.width = Math.round(width * ratio);
      el.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (!width || !height) return;
      ctx.fillStyle = ctx.strokeStyle = getComputedStyle(el).getPropertyValue("--frost-crystal").trim() || "white";
      const random = seeded(7);

      // Speckles: thick at the right edge, thinning out to the left.
      const density = (x: number, y: number) => {
        const fromRight = (width - x) / width;
        const fromTop = y / height;
        const right = 0.95 * Math.exp(-fromRight / 0.08) + 0.4 * Math.exp(-fromRight / 0.3);
        const top = 0.45 * Math.exp(-fromTop / 0.18) * Math.exp(-fromRight / 0.35);
        const rime = 0.5 * Math.exp(-(x / width) / 0.05) * Math.exp(-(1 - fromTop) / 0.35);
        return Math.min(1, right + top + rime);
      };
      const speckles = Math.round((width * height) / 14);
      for (let n = 0; n < speckles; n++) {
        const x = random() * width;
        const y = random() * height;
        const d = density(x, y);
        if (random() > d) continue;
        ctx.globalAlpha = 0.2 + 0.6 * random() * d;
        const r = 0.35 + random() * 0.65;
        ctx.fillRect(x, y, r * 2, r * 2);
      }

      // Crystals: thin needles that grow inward and fork once or twice.
      const needle = (x: number, y: number, angle: number, length: number, alpha: number, depth: number) => {
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(x, y);
        let px = x;
        let py = y;
        const steps = Math.max(2, Math.round(length / 5));
        for (let s = 1; s <= steps; s++) {
          const a = angle + (random() - 0.5) * 0.25;
          px += (Math.cos(a) * length) / steps;
          py += (Math.sin(a) * length) / steps;
          ctx.lineTo(px, py);
          if (depth > 0 && random() < 0.18) {
            const side = random() < 0.5 ? -1 : 1;
            ctx.stroke();
            needle(px, py, angle + side * (0.5 + random() * 0.4), length * (0.2 + random() * 0.25), alpha * 0.8, depth - 1);
            ctx.globalAlpha = alpha;
            ctx.lineWidth = 0.6;
            ctx.beginPath();
            ctx.moveTo(px, py);
          }
        }
        ctx.stroke();
      };
      const reach = Math.min(height * 0.9, 60);
      for (let n = 0; n < 34; n++) {
        // From the right edge, pointing left.
        needle(width - random() * 3, random() * height, Math.PI + (random() - 0.5) * 1.1, 6 + random() ** 2 * reach, 0.18 + random() * 0.3, 2);
      }
      for (let n = 0; n < 30; n++) {
        // From the top edge on the right, pointing down; denser near the corner.
        const x = width - (random() ** 1.6) * width * 0.45;
        needle(x, random() * 2, Math.PI / 2 + (random() - 0.5) * 0.9, 5 + random() ** 2 * reach * 0.6, 0.15 + random() * 0.3, 1);
      }
      ctx.globalAlpha = 1;
    };
    paint();
    const observer = new ResizeObserver(paint);
    observer.observe(el);
    const themes = new MutationObserver(paint);
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-style"] });
    return () => {
      observer.disconnect();
      themes.disconnect();
    };
  }, []);

  return <canvas ref={canvas} className={className ? `ui-frost ${className}` : "ui-frost"} aria-hidden />;
}
