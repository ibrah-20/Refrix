'use client';

import { useEffect, useId, useRef, useState } from 'react';
import clsx from 'clsx';
import { Loader2, X } from 'lucide-react';

let supportsDisplayTransition;

function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !window.CSS?.supports?.('transition-behavior', 'allow-discrete') ||
    !document.body
  ) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

async function closeTopLayer(dialog) {
  if (!dialog || !dialog.open) return;

  if (!supportsTopLayerExit()) {
    if (dialog.hasAttribute('data-closing')) return;
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations ? dialog.getAnimations({ subtree: true }) : [];
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }

  if (dialog.open) {
    dialog.close();
  }
}

export default function AdminPromptDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  subject = null,
  label,
  placeholder = '',
  helperText = '',
  quickOptions = [],
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'primary',
  required = false,
  requiredMessage = 'Please enter a reason before continuing.',
  icon = null,
}) {
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const submittingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const titleId = useId();
  const descId = useId();
  const inputId = useId();
  const errorId = useId();

  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Retain last active content during close animation so subject/title do not flash empty
  const [cachedProps, setCachedProps] = useState({
    title,
    description,
    subject,
    label,
    placeholder,
    helperText,
    quickOptions,
    confirmLabel,
    cancelLabel,
    variant,
    required,
    requiredMessage,
    icon,
  });

  useEffect(() => {
    if (open) {
      setCachedProps({
        title,
        description,
        subject,
        label,
        placeholder,
        helperText,
        quickOptions,
        confirmLabel,
        cancelLabel,
        variant,
        required,
        requiredMessage,
        icon,
      });
    }
  }, [
    open,
    title,
    description,
    subject,
    label,
    placeholder,
    helperText,
    quickOptions,
    confirmLabel,
    cancelLabel,
    variant,
    required,
    requiredMessage,
    icon,
  ]);

  const active = open
    ? {
        title,
        description,
        subject,
        label,
        placeholder,
        helperText,
        quickOptions,
        confirmLabel,
        cancelLabel,
        variant,
        required,
        requiredMessage,
        icon,
      }
    : cachedProps;

  useEffect(() => {
    submittingRef.current = submitting;
  }, [submitting]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      dialog.removeAttribute('data-closing');
      setValue('');
      setError('');
      setSubmitting(false);
      submittingRef.current = false;
      if (!dialog.open) {
        dialog.showModal();
      }
      const rafId = requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
      return () => cancelAnimationFrame(rafId);
    }

    if (dialog.open) {
      closeTopLayer(dialog);
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleCancel = (event) => {
      event.preventDefault();
      if (submittingRef.current) return;
      closeTopLayer(dialog);
    };

    const handleClose = () => {
      dialog.returnValue = '';
      dialog.removeAttribute('data-closing');
      setValue('');
      setError('');
      setSubmitting(false);
      submittingRef.current = false;
      onCloseRef.current?.();
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleClose);

    let cleanupLightDismiss = null;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const isOutside = (event) => {
        const rect = dialog.getBoundingClientRect();
        return (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        );
      };

      let pressedOutside = false;
      const handlePointerDown = (event) => {
        pressedOutside = isOutside(event);
      };
      const handlePointerUp = (event) => {
        if (pressedOutside && isOutside(event) && !submittingRef.current) {
          closeTopLayer(dialog);
        }
        pressedOutside = false;
      };

      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
      cleanupLightDismiss = () => {
        dialog.removeEventListener('pointerdown', handlePointerDown);
        dialog.removeEventListener('pointerup', handlePointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleClose);
      cleanupLightDismiss?.();
    };
  }, []);

  const handleDismiss = () => {
    if (submittingRef.current) return;
    closeTopLayer(dialogRef.current);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submittingRef.current) return;

    const trimmed = value.trim();
    if (active.required && !trimmed) {
      setError(active.requiredMessage);
      inputRef.current?.focus();
      return;
    }

    setError('');
    setSubmitting(true);
    submittingRef.current = true;
    try {
      await onConfirm(trimmed);
      setSubmitting(false);
      submittingRef.current = false;
      await closeTopLayer(dialogRef.current);
    } catch {
      setSubmitting(false);
      submittingRef.current = false;
    }
  };

  const handleSelectQuickOption = (option) => {
    if (submitting) return;
    setValue(option);
    setError('');
    inputRef.current?.focus();
  };

  const Icon = active.icon;
  const isDanger = active.variant === 'danger';
  const isNeutral = active.variant === 'neutral';

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby={titleId}
      aria-describedby={active.description ? descId : undefined}
      className={clsx(
        'admin-dialog m-auto p-0 w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-dark-900 text-slate-100 shadow-2xl shadow-black/60 border',
        isDanger ? 'border-red-500/30' : 'border-slate-700/80'
      )}
    >
      <form onSubmit={handleSubmit} className="p-6 space-y-5" noValidate>
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            {Icon && (
              <div
                className={clsx(
                  'w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border',
                  isDanger
                    ? 'bg-red-500/10 text-red-400 border-red-500/20'
                    : isNeutral
                    ? 'bg-slate-800 text-slate-300 border-slate-700'
                    : 'bg-brand-500/10 text-brand-400 border-brand-500/20'
                )}
              >
                <Icon className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <h1 id={titleId} className="text-base font-bold text-white leading-snug">
                {active.title}
              </h1>
              {active.description && (
                <p id={descId} className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                  {active.description}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleDismiss}
            disabled={submitting}
            aria-label="Close dialog"
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800/80 transition-colors disabled:opacity-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Target Subject Card */}
        {active.subject && (
          <div className="bg-dark-800/80 border border-slate-700/60 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-white truncate">{active.subject.name}</p>
              {active.subject.detail && (
                <p className="text-xs text-slate-400 truncate mt-0.5">{active.subject.detail}</p>
              )}
            </div>
            {active.subject.badge && (
              <span className={clsx(active.subject.badgeClass || 'badge-yellow', 'shrink-0')}>
                {active.subject.badge}
              </span>
            )}
          </div>
        )}

        {/* Quick Reason Presets */}
        {active.quickOptions?.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-400">Quick reasons</p>
            <div className="flex flex-wrap gap-1.5">
              {active.quickOptions.map((option) => {
                const selected = value.trim() === option;
                return (
                  <button
                    key={option}
                    type="button"
                    onClick={() => handleSelectQuickOption(option)}
                    disabled={submitting}
                    className={clsx(
                      'text-xs px-2.5 py-1 rounded-lg border transition-colors',
                      selected
                        ? isDanger
                          ? 'bg-red-500/20 text-red-300 border-red-500/40'
                          : 'bg-brand-500/20 text-brand-300 border-brand-500/40'
                        : 'bg-dark-800 text-slate-300 border-slate-700 hover:border-slate-600 hover:text-white'
                    )}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Reason / Note Input */}
        <div>
          <label htmlFor={inputId} className="label flex items-center gap-1">
            <span>{active.label}</span>
            {active.required && <span className="text-red-400">*</span>}
          </label>
          <textarea
            ref={inputRef}
            id={inputId}
            rows={3}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) setError('');
            }}
            placeholder={active.placeholder}
            required={active.required}
            disabled={submitting}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            className={clsx(
              'input text-sm resize-none',
              isDanger && 'focus:border-red-500 focus:ring-red-500/30',
              error && 'border-red-500/70 focus:border-red-500 focus:ring-red-500/30'
            )}
          />
          {error ? (
            <p id={errorId} className="text-xs text-red-400 mt-1.5">
              {error}
            </p>
          ) : (
            active.helperText && (
              <p className="text-xs text-slate-500 mt-1.5">{active.helperText}</p>
            )
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-800/80">
          <button
            type="button"
            onClick={handleDismiss}
            disabled={submitting}
            className="btn-secondary text-sm py-2.5 px-4"
          >
            {active.cancelLabel}
          </button>
          <button
            type="submit"
            disabled={submitting || (active.required && !value.trim())}
            className={clsx(
              isDanger
                ? 'bg-red-600 hover:bg-red-500 text-white font-semibold text-sm py-2.5 px-4 rounded-lg transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed active:scale-95 flex items-center justify-center gap-2 shadow-lg shadow-red-950/40'
                : isNeutral
                ? 'btn-secondary text-sm py-2.5 px-4 disabled:opacity-50 disabled:cursor-not-allowed'
                : 'btn-primary text-sm py-2.5 px-4'
            )}
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            {submitting ? 'Saving...' : active.confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
