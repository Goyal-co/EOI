"use client";

import * as React from "react";
import { X } from "lucide-react";
import { cn } from "../lib/utils";
import { Portal } from "./portal";

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  side?: "left" | "right";
  className?: string;
}

export function Drawer({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  side = "right",
  className,
}: DrawerProps) {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;

  React.useEffect(() => {
    if (open) document.body.style.overflow = "hidden";
    else document.body.style.overflow = "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusPanel = () => {
      const panel = panelRef.current;
      if (panel && !panel.contains(document.activeElement)) panel.focus();
    };
    focusPanel();
    const frame = window.requestAnimationFrame(focusPanel);
    const timer = window.setInterval(() => {
      if (!panelRef.current) return;
      focusPanel();
      window.clearInterval(timer);
    }, 30);
    const stop = window.setTimeout(() => window.clearInterval(timer), 1000);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        const panel = panelRef.current;
        if (!panel) return;
        const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
        const top = dialogs[dialogs.length - 1];
        if (top && top !== panel && !panel.contains(top)) return;
        const focusable = Array.from(
          panel.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (focusable.length === 0) {
          event.preventDefault();
          panel.focus();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (!panel.contains(active) || active === panel) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        } else if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const panel = panelRef.current;
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
      const top = dialogs[dialogs.length - 1];
      if (top && panel && top !== panel && !panel.contains(top)) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('[role="listbox"], [data-state="open"][role="menu"]')) return;
      event.preventDefault();
      onCloseRef.current();
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearInterval(timer);
      window.clearTimeout(stop);
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <Portal>
      <div className="fixed inset-0 z-[200]" role="presentation">
        <div
          className="absolute inset-0 bg-navy/60 backdrop-blur-[2px] animate-in fade-in duration-200"
          onClick={onClose}
          aria-hidden="true"
        />
        <div
          ref={panelRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={title || "Details"}
          className={cn(
            "absolute inset-y-0 flex w-full max-w-full flex-col bg-surface shadow-modal outline-none sm:max-w-lg",
            "pb-[env(safe-area-inset-bottom)]",
            "animate-in duration-300",
            side === "right"
              ? "right-0 slide-in-from-right"
              : "left-0 slide-in-from-left",
            className
          )}
        >
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-border/60 px-6 py-5">
            <div className="min-w-0">
              {title && <h2 className="text-section-title leading-tight">{title}</h2>}
              {description && <p className="mt-1.5 text-caption">{description}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="shrink-0 rounded-lg p-2 text-muted-foreground transition-colors hover:bg-blue-50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/20"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5">
            {children}
          </div>

          {footer && (
            <div className="flex shrink-0 items-center justify-end gap-3 border-t border-border/60 bg-blue-50/40 px-6 py-4">
              {footer}
            </div>
          )}
        </div>
      </div>
    </Portal>
  );
}
