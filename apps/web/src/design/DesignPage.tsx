import { Suspense, lazy, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowUp, Plus, Settings, Trash2, Zap } from "lucide-react";
import {
  Badge,
  Button,
  DiffView,
  Field,
  IconButton,
  Input,
  Kbd,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Popover,
  Logo,
  Frost,
  Snowfall,
  ProviderMark,
  Segmented,
  Spinner,
  Switch,
} from "./components.tsx";
import "./design-page.css";

const CodeView = lazy(() => import("./CodeView.tsx").then((m) => ({ default: m.CodeView })));

const SAMPLE_CODE = `// The Files panel shows code read-only.
export function greet(name: string): string {
  const count = 3;
  return \`Hello, \${name}! (\${count})\`;
}
`;

const COLORS = [
  ["--bg", "Background"],
  ["--surface", "Surface"],
  ["--surface-raised", "Raised"],
  ["--surface-hover", "Hover"],
  ["--surface-active", "Active"],
  ["--border", "Border"],
  ["--text", "Text"],
  ["--text-secondary", "Secondary"],
  ["--text-muted", "Muted"],
  ["--accent", "Accent"],
  ["--success", "Success"],
  ["--warning", "Warning"],
  ["--danger", "Danger"],
  ["--brand-claude", "Claude"],
  ["--brand-gemini", "Gemini"],
] as const;

const TYPE = [
  ["--text-xl", "Heading", 500],
  ["--text-lg", "Title", 600],
  ["--text-md", "Body, the default size", 400],
  ["--text-sm", "Small labels and metadata", 400],
  ["--text-xs", "Tiny hints", 400],
] as const;

const RADII = ["--radius-sm", "--radius-md", "--radius-lg", "--radius-xl"];

/** A living catalog of the tokens and primitives. Open it at #/design. */
export function DesignPage() {
  const [on, setOn] = useState(true);
  const [speed, setSpeed] = useState<"standard" | "fast">("standard");
  const [menu, setMenu] = useState(false);
  const [picked, setPicked] = useState("Opus 5.5");

  return (
    <div className="ds">
      <header className="ds-head">
        <a className="ui-btn ui-btn--ghost ui-btn--sm" href="#/">
          <ArrowLeft size={14} /> Back to Mugen
        </a>
        <h1>Mugen design system</h1>
        <p>
          Tokens live in <code>design/tokens.css</code>, primitives in <code>design/components.tsx</code>.
          Change a token and every screen follows.
        </p>
      </header>

      <Section title="Color">
        <div className="ds-swatches">
          {COLORS.map(([token, name]) => (
            <div key={token} className="ds-swatch">
              <span className="ds-swatch__chip" style={{ background: `var(${token})` }} />
              <span>{name}</span>
              <code>{token}</code>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Type">
        <div className="ds-stack">
          {TYPE.map(([token, sample, weight]) => (
            <div key={token} className="ds-type">
              <code>{token}</code>
              <span style={{ fontSize: `var(${token})`, fontWeight: weight }}>{sample}</span>
            </div>
          ))}
          <div className="ds-type">
            <code>--font-mono</code>
            <span style={{ fontFamily: "var(--font-mono)" }}>D:\IT-Project\mugen\apps\server</span>
          </div>
        </div>
      </Section>

      <Section title="Shape">
        <div className="ds-row">
          {RADII.map((r) => (
            <div key={r} className="ds-radius" style={{ borderRadius: `var(${r})` }}>
              <code>{r}</code>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Buttons">
        <div className="ds-row">
          <Button variant="primary">Primary</Button>
          <Button variant="accent">Accent</Button>
          <Button variant="secondary" icon={<Plus size={14} />}>Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger" icon={<Trash2 size={14} />}>Delete</Button>
          <Button variant="secondary" disabled>Disabled</Button>
          <Button variant="secondary" size="sm">Small</Button>
        </div>
        <div className="ds-row">
          <IconButton label="Settings"><Settings size={15} /></IconButton>
          <IconButton label="Pressed" pressed><Zap size={15} /></IconButton>
          <IconButton label="Stop" tone="round"><span className="ds-square" /></IconButton>
          <IconButton label="Send" tone="solid"><ArrowUp size={16} /></IconButton>
          <IconButton label="Send" tone="solid" disabled><ArrowUp size={16} /></IconButton>
        </div>
      </Section>

      <Section title="Inputs">
        <div className="ds-grid">
          <Field label="Project folder" hint="Where the agent works.">
            <Input placeholder="D:\IT-Project\my-app" />
          </Field>
          <div className="ds-stack">
            <label className="ds-inline">
              <Switch checked={on} onChange={setOn} label="Enable Claude" />
              Enable Claude
            </label>
            <Segmented
              label="Speed"
              value={speed}
              onChange={setSpeed}
              options={[
                { value: "standard", label: "Standard" },
                { value: "fast", label: "Fast", icon: <Zap size={12} /> },
              ]}
            />
          </div>
        </div>
      </Section>

      <Section title="Status">
        <div className="ds-row">
          <Badge>Neutral</Badge>
          <Badge tone="accent">v1.5.24</Badge>
          <Badge tone="success" dot>Authenticated</Badge>
          <Badge tone="danger" dot>Not found</Badge>
          <Spinner />
          <Kbd>Ctrl</Kbd>
          <Kbd>Enter</Kbd>
          <Logo size={24} label="Mugen" />
          <ProviderMark provider="claude" size={16} />
          <ProviderMark provider="antigravity" size={16} />
          <ProviderMark provider="codex" size={16} />
          <ProviderMark provider="opencode" size={16} />
          <ProviderMark provider="kiro" size={16} />
          <ProviderMark provider="grok" size={16} />
          <ProviderMark provider="muse" size={16} />
        </div>
      </Section>

      <Section title="CodeView">
        <div className="ds-code">
          <Suspense fallback={<Spinner />}>
            <CodeView path="greet.ts" text={SAMPLE_CODE} />
          </Suspense>
        </div>
      </Section>

      <Section title="Snowfall">
        <div className="ds-snow">
          <div className="ds-snow__bar composer-shell">
            <Snowfall pile className="composer-snow" />
            <div className="ds-snow__box composer">
              <Frost className="composer-frost" />
            </div>
          </div>
        </div>
      </Section>

      <Section title="Diff">
        <DiffView
          path="src/greet.ts"
          oldText={'export function greet(name: string) {\n  return "Hello " + name;\n}\n'}
          newText={'export function greet(name: string) {\n  return `Hello, ${name}!`;\n}\n'}
          onOpen={() => {}}
        />
      </Section>

      <Section title="Menu">
        <Popover
          open={menu}
          onClose={() => setMenu(false)}
          width={260}
          trigger={
            <Button variant="secondary" onClick={() => setMenu(!menu)} aria-expanded={menu}>
              {picked}
            </Button>
          }
        >
          <MenuLabel>Claude</MenuLabel>
          {["Opus 5.5", "Sonnet 5.5", "Haiku 5.5"].map((m) => (
            <MenuItem
              key={m}
              icon={<ProviderMark provider="claude" />}
              label={`Claude ${m}`}
              selected={picked === m}
              onSelect={() => {
                setPicked(m);
                setMenu(false);
              }}
            />
          ))}
          <MenuSeparator />
          <MenuLabel>Antigravity</MenuLabel>
          <MenuItem
            icon={<ProviderMark provider="antigravity" />}
            label="Gemini 4 Neon"
            selected={picked === "Gemini 4 Neon"}
            onSelect={() => {
              setPicked("Gemini 4 Neon");
              setMenu(false);
            }}
          />
        </Popover>
      </Section>
    </div>
  );
}

function Section(props: { title: string; children: ReactNode }) {
  return (
    <section className="ds-section">
      <h2>{props.title}</h2>
      <div className="ds-section__body">{props.children}</div>
    </section>
  );
}
