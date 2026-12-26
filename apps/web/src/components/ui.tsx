import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { IconClose } from './icons';
import { fmtTime } from '../lib/api';

// ---------------------------------------------------------------- toasts
type Toast = { id: number; message: string; kind: 'ok' | 'error' | 'info' };
const ToastCtx = createContext<{ push: (message: string, kind?: Toast['kind']) => void }>({ push: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((message: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4200);
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.message}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx).push;

// ---------------------------------------------------------------- modal
export function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide,
  footer,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  footer?: ReactNode;
}) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="inline" style={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <div>
            <h2>{title}</h2>
            {subtitle ? <p className="modal-sub">{subtitle}</p> : null}
          </div>
          <button className="btn-icon" onClick={onClose} aria-label="Close">
            <IconClose />
          </button>
        </div>
        {children}
        {footer ? (
          <div className="inline" style={{ justifyContent: 'flex-end', marginTop: 18, gap: 8 }}>
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- drawer
export function Drawer({ title, onClose, children, actions }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
  return (
    <aside className="drawer" aria-label={title}>
      <header className="drawer-head">
        <strong style={{ fontSize: 13.5, letterSpacing: '-0.01em' }}>{title}</strong>
        <div className="inline" style={{ gap: 4 }}>
          {actions}
          <button className="btn-icon" onClick={onClose} aria-label="Close panel">
            <IconClose />
          </button>
        </div>
      </header>
      <div className="drawer-body">{children}</div>
    </aside>
  );
}

// ---------------------------------------------------------------- form bits
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
      {hint ? <div className="form-hint">{hint}</div> : null}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

// ---------------------------------------------------------------- scrubber
export function Scrubber({
  value,
  max,
  onSeek,
  showTimes = false,
  ariaLabel = 'Seek',
}: {
  value: number;
  max: number;
  onSeek: (v: number) => void;
  showTimes?: boolean;
  ariaLabel?: string;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const pct = max > 0 ? Math.min(100, ((drag ?? value) / max) * 100) : 0;
  const commit = (clientX: number, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    onSeek(ratio * max);
  };
  return (
    <div className="pb-progress">
      {showTimes ? <span className="pb-time">{fmtTime(drag ?? value)}</span> : null}
      <div
        className="scrub"
        role="slider"
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={Math.round(max)}
        aria-valuenow={Math.round(drag ?? value)}
        tabIndex={0}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          setDrag(0);
          commit(e.clientX, e.currentTarget);
        }}
        onPointerMove={(e) => {
          if (drag === null) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
          setDrag(ratio * max);
        }}
        onPointerUp={(e) => {
          if (drag !== null) onSeek(drag);
          setDrag(null);
          (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') onSeek(Math.min(max, value + 5));
          if (e.key === 'ArrowLeft') onSeek(Math.max(0, value - 5));
        }}
      >
        <div className="scrub-track">
          <div className="scrub-fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="scrub-handle" style={{ left: `${pct}%` }} />
      </div>
      {showTimes ? <span className="pb-time">{fmtTime(max)}</span> : null}
    </div>
  );
}

// ---------------------------------------------------------------- misc
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children ? <p>{children}</p> : null}
    </div>
  );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function SkeletonRows({ count = 6 }: { count?: number }) {
  return (
    <div className="stack">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height: 48, opacity: 1 - i * 0.08 }} />
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          role="tab"
          aria-selected={value === tab.id}
          className={`tab ${value === tab.id ? 'active' : ''}`}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
