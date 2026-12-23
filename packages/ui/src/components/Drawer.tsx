import React, { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../pump-ds/index.js';

export interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  /** Pinned below the body (actions); the body scrolls, the footer does not. */
  footer?: React.ReactNode;
  /** `xwide` fits an editor beside a preview (e.g. report templates). */
  widthVariant?: 'default' | 'wide' | 'xwide';
  /** An exact width in px (capped to the window); overrides `widthVariant`. */
  width?: number;
  /** Shown before the title. */
  icon?: React.ReactNode;
  /** A muted line under the title. */
  subtitle?: React.ReactNode;
  /**
   * The children lay out the body themselves (no padding, no scroll): for a
   * drawer whose body splits into a scrolling form and a fixed strip or pane.
   */
  flushBody?: boolean;
}

const DRAWER_BASE_Z_INDEX = 1000;

// Tracks the stack of currently-open drawers so that:
// 1. Pressing Escape only dismisses the topmost drawer.
// 2. Each nested drawer gets a higher z-index pair (backdrop + container) so
//    its scrim dims and blocks pointer events on the parent drawer behind it.
const openStack: symbol[] = [];
const stackListeners = new Set<() => void>();

function notifyStack() {
  for (const listener of stackListeners) listener();
}

function subscribeStack(listener: () => void): () => void {
  stackListeners.add(listener);
  return () => {
    stackListeners.delete(listener);
  };
}

export const Drawer: React.FC<DrawerProps> = ({
  isOpen,
  onClose,
  title,
  children,
  footer,
  widthVariant = 'default',
  width,
  icon,
  subtitle,
  flushBody = false,
}) => {
  const [id] = useState<symbol>(() => Symbol('drawer'));

  useLayoutEffect(() => {
    if (!isOpen) return;
    openStack.push(id);
    notifyStack();
    return () => {
      const i = openStack.lastIndexOf(id);
      if (i >= 0) openStack.splice(i, 1);
      notifyStack();
    };
  }, [isOpen, id]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openStack[openStack.length - 1] === id) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, id, onClose]);

  const depth = useSyncExternalStore(
    subscribeStack,
    () => Math.max(0, openStack.indexOf(id)),
    () => 0,
  );

  if (!isOpen) return null;

  const backdropStyle = depth > 0 ? { zIndex: DRAWER_BASE_Z_INDEX + depth * 2 } : undefined;
  const containerStyle: React.CSSProperties | undefined =
    depth > 0 || width
      ? {
          ...(depth > 0 ? { zIndex: DRAWER_BASE_Z_INDEX + depth * 2 + 1 } : {}),
          ...(width ? { maxWidth: `min(${width}px, 96vw)` } : {}),
        }
      : undefined;

  return createPortal(
    <>
      {/* Backdrop */}
      <div className="drawer-backdrop" style={backdropStyle} onClick={onClose} />

      {/* Drawer Canvas */}
      <div
        className={`drawer-container${widthVariant === 'default' ? '' : ` drawer-container--${widthVariant}`}`}
        style={containerStyle}
      >
        {/* Header */}
        <div className="drawer-header">
          <div className="drawer-heading">
            {icon && <span className="drawer-heading-icon">{icon}</span>}
            <div className="drawer-heading-text">
              <span className="drawer-title">{title}</span>
              {subtitle && <span className="drawer-subtitle">{subtitle}</span>}
            </div>
          </div>
          <button onClick={onClose} className="drawer-close-btn" aria-label="Close drawer">
            <Icon name="x" size="md" />
          </button>
        </div>

        {/* Body */}
        <div className={flushBody ? 'drawer-body drawer-body--flush' : 'drawer-body'}>
          {children}
        </div>

        {/* Footer */}
        {footer && <div className="drawer-footer">{footer}</div>}
      </div>
    </>,
    document.body,
  );
};
