import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { ComponentType, ReactNode } from "react";
import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Button } from "../components/Button";
import {
  loginButtonClasses,
  loginCardCornerButtonClasses,
} from "../auth/LoginCardParts";
import { cn } from "../lib/utils";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { ModalOverlay } from "../components/layers/ModalOverlay";

type ModalIconWeight = "bold" | "duotone" | "fill" | "regular";

type ModalIcon = ComponentType<{
  size?: number;
  weight?: ModalIconWeight;
}>;

export interface ConfirmActionModalProps {
  id: string;
  isOpen: boolean;
  isPending?: boolean;
  /**
   * Holds the confirming button back until the caller is satisfied, for an
   * action that asks for more than a click (a phrase typed in the
   * description, say).
   */
  confirmDisabled?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  icon: ModalIcon;
  /** Defaults to the two-tone style; pass "regular" for a plain outline. */
  iconWeight?: ModalIconWeight;
  title: string;
  description: ReactNode;
  cancelLabel: string;
  confirmLabel: string;
  pendingLabel: string;
  tone?: "accent" | "danger";
  /** A question that must be answered before going on: `alertdialog`. */
  alert?: boolean;
  /**
   * Which button is the highlighted one: last in the default look, first
   * (on top) in the login card's. Defaults to the confirming button;
   * "cancel" highlights the safe choice instead and leaves the confirming
   * button unhighlighted.
   */
  emphasis?: "confirm" | "cancel";
  /**
   * Close first, then confirm: for an action that takes effect elsewhere
   * (signing out moves the page on). The dialog's Back-button history entry
   * is gone by the time `onConfirm` runs, so stepping it back cannot undo a
   * navigation the action starts.
   */
  closeOnConfirm?: boolean;
  /**
   * With `closeOnConfirm`: runs at the confirming click, before `onClose`,
   * so the close can tell a confirm from a cancel.
   */
  onConfirmStart?: () => void;
  /**
   * Shows the cancelling button only, highlighted: for a question whose
   * only answer is no (the action would be refused). `cancelLabel` names it.
   * Kept in the same list as the two buttons, so a dialog that turns into
   * this one keeps focus on its cancelling button.
   */
  cancelOnly?: boolean;
  /**
   * Form fields under the description, for an action that needs a few
   * values. The first field takes focus when the dialog opens, and Enter in
   * a field confirms.
   */
  children?: ReactNode;
  /** "wide": room for a list or a table between the words and the buttons. */
  size?: "default" | "wide";
  /**
   * "loginCard": the login pop-up's look (see auth/LoginCardParts): a large
   * title over one quiet line, the confirming button full width with the
   * accent's fill and the other quieter under it, the close in the corner.
   * For a short question that needs no fields.
   */
  appearance?: "default" | "loginCard";
  /** "loginCard" only: leave out the round icon above the title. */
  hideIcon?: boolean;
  /**
   * Larger, clearer buttons for a warning that must not be missed: both at
   * least 44px tall, the confirming one in the danger style and Cancel the
   * quiet one. Only in the default look.
   */
  emphasizedActions?: boolean;
  /** For the backdrop: a higher layer, over a screen that has its own. */
  overlayClassName?: string;
}

/** The default frame's own close button: 32px square, 8px corners. */
const CONFIRM_CLOSE_BUTTON_CLASS =
  "flex size-8 shrink-0 items-center justify-center rounded-lg p-1.5 text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) disabled:cursor-not-allowed disabled:opacity-50";

const ACTION_BUTTON_CLASS =
  "min-w-32 flex-1 font-bold! sm:flex-none max-[480px]:min-h-11 max-[480px]:w-full";

const QUIET_ACTION_BUTTON_CLASS =
  "bg-(--surface-strong)! text-(--text-secondary)! shadow-none! hover:bg-(--hover)! hover:text-(--text)!";

export function ConfirmActionModal({
  id,
  isOpen,
  isPending = false,
  confirmDisabled = false,
  onClose,
  onConfirm,
  icon: Icon,
  iconWeight = "duotone",
  title,
  description,
  cancelLabel,
  confirmLabel,
  pendingLabel,
  tone = "accent",
  alert = false,
  emphasis = "confirm",
  closeOnConfirm = false,
  onConfirmStart,
  cancelOnly = false,
  children,
  size = "default",
  appearance = "default",
  hideIcon = false,
  emphasizedActions = false,
  overlayClassName,
}: ConfirmActionModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const fieldsRef = useRef<HTMLFormElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  const isDanger = tone === "danger";
  const cancelEmphasized = emphasis === "cancel" || cancelOnly;

  const dismissThen = useBackDismiss({
    enabled: !isPending,
    open: isOpen,
    onDismiss: onClose,
  });
  const dismissModal = useCallback(() => {
    if (isPending) return;
    dismissThen(() => {});
  }, [dismissThen, isPending]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const previousActiveElement =
      typeof document !== "undefined"
        ? (document.activeElement as HTMLElement | null)
        : null;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        dismissModal();
        return;
      }

      if (event.key !== "Tab") return;

      // In page order: the close button, any fields, then the two actions.
      const focusableElements = Array.from(
        dialogRef.current?.querySelectorAll<
          HTMLButtonElement | HTMLInputElement
        >("button, input") ?? [],
      ).filter((element) => !element.disabled);

      if (!focusableElements.length) return;
      const first = focusableElements[0]!;
      const last = focusableElements[focusableElements.length - 1]!;

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    // Freeze the page behind the dialog. If another panel already holds the
    // lock, leave it alone so it is not released early (see OrderRefundModal).
    const originalOverflow = document.body.style.overflow;
    const lockedHere = originalOverflow !== "hidden";
    if (lockedHere) document.body.style.overflow = "hidden";

    const focusTimer = window.setTimeout(
      () =>
        (
          fieldsRef.current?.querySelector<HTMLInputElement>("input") ??
          cancelBtnRef.current
        )?.focus(),
      50,
    );

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.clearTimeout(focusTimer);
      if (lockedHere) document.body.style.overflow = originalOverflow;
      previousActiveElement?.focus();
    };
  }, [dismissModal, isOpen]);

  if (!isOpen || typeof document === "undefined") return null;

  const iconClassName = isDanger
    ? "bg-[color-mix(in_srgb,var(--danger)_10%,var(--surface-strong))] text-(--danger)"
    : "bg-(--accent-soft) text-(--accent-ink,var(--accent))";

  const cancelButton = (
    <Button
      key="cancel"
      ref={cancelBtnRef}
      motion="static"
      variant={emphasizedActions ? "quiet" : undefined}
      className={cn(
        ACTION_BUTTON_CLASS,
        emphasizedActions
          ? "min-h-11"
          : !cancelEmphasized && QUIET_ACTION_BUTTON_CLASS,
      )}
      onClick={dismissModal}
      disabled={isPending}
    >
      {cancelLabel}
    </Button>
  );
  const confirmButton = (
    <Button
      key="confirm"
      ref={confirmBtnRef}
      motion="static"
      variant={emphasizedActions && isDanger ? "danger" : undefined}
      className={cn(
        ACTION_BUTTON_CLASS,
        emphasizedActions && "min-h-11",
        cancelEmphasized && QUIET_ACTION_BUTTON_CLASS,
      )}
      onClick={
        closeOnConfirm
          ? () => {
              onConfirmStart?.();
              dismissThen(onConfirm);
            }
          : onConfirm
      }
      disabled={isPending || confirmDisabled}
      aria-busy={isPending}
    >
      {isPending && <CircleNotch size={15} className="animate-spin" />}
      {isPending ? pendingLabel : confirmLabel}
    </Button>
  );

  if (appearance === "loginCard") {
    const loginConfirmButton = (
      <button
        key="confirm"
        ref={confirmBtnRef}
        type="button"
        className={cn(
          loginButtonClasses.base,
          cancelEmphasized
            ? loginButtonClasses.secondary
            : isDanger
              ? // The Logout row's look: red text and icon on a soft red tint.
                "border-0 bg-[color-mix(in_srgb,var(--danger)_9%,var(--surface-strong))] text-(--danger) hover:bg-[color-mix(in_srgb,var(--danger)_15%,var(--surface-strong))] disabled:opacity-70"
              : loginButtonClasses.primary,
        )}
        onClick={
          closeOnConfirm
            ? () => {
                onConfirmStart?.();
                dismissThen(onConfirm);
              }
            : onConfirm
        }
        disabled={isPending || confirmDisabled}
        aria-busy={isPending}
      >
        {isPending ? (
          <CircleNotch
            size={16}
            weight="bold"
            className="animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : isDanger && !cancelEmphasized ? (
          <Icon size={20} weight="regular" />
        ) : null}
        {isPending ? pendingLabel : confirmLabel}
      </button>
    );
    const loginCancelButton = (
      <button
        key="cancel"
        ref={cancelBtnRef}
        type="button"
        className={cn(
          loginButtonClasses.base,
          cancelEmphasized
            ? loginButtonClasses.primary
            : loginButtonClasses.secondary,
        )}
        onClick={dismissModal}
        disabled={isPending}
      >
        {cancelLabel}
      </button>
    );
    return createPortal(
      <ModalOverlay
        tone="page"
        className={overlayClassName}
        onClick={dismissModal}
        role={alert ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <div
          ref={dialogRef}
          className="relative w-full max-w-95 rounded-[20px] border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-(--card-surface,var(--surface)) px-[clamp(20px,6vw,28px)] pt-7 pb-6 text-(--text) animate-in zoom-in-95 duration-150"
          style={{
            boxShadow: "var(--card-floating-shadow,var(--card-shadow))",
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            ref={closeBtnRef}
            type="button"
            className={cn(loginCardCornerButtonClasses, "right-3.5")}
            onClick={dismissModal}
            disabled={isPending}
            aria-label="Close dialog"
          >
            <X size={18} weight="bold" aria-hidden="true" />
          </button>
          {hideIcon ? null : (
            <div
              className={cn(
                "flex size-12 items-center justify-center rounded-[14px]",
                iconClassName,
              )}
              aria-hidden="true"
            >
              <Icon size={24} weight={iconWeight} />
            </div>
          )}
          <h2
            id={titleId}
            className={cn(
              "mb-0 text-2xl leading-7.5 font-bold tracking-[-0.3px] text-(--text)",
              hideIcon ? "mt-0 pr-9" : "mt-5",
            )}
          >
            {title}
          </h2>
          <p
            id={descriptionId}
            className="mt-1.5 mb-0 text-[0.9375rem] leading-5.5 text-(--muted)"
          >
            {description}
          </p>
          <div className="mt-7 flex flex-col gap-2.5">
            {cancelOnly
              ? [loginCancelButton]
              : cancelEmphasized
                ? [loginCancelButton, loginConfirmButton]
                : [loginConfirmButton, loginCancelButton]}
          </div>
        </div>
      </ModalOverlay>,
      document.body,
    );
  }

  return createPortal(
    <ModalOverlay
      tone="page"
      className={cn("overscroll-contain", overlayClassName)}
      onClick={dismissModal}
      role={alert ? "alertdialog" : "dialog"}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
    >
      <div
        ref={dialogRef}
        className={cn(
          "relative max-h-full w-full overflow-y-auto overscroll-contain rounded-2xl border border-(--border) bg-(--card-surface,var(--surface)) p-5 text-(--text) shadow-2xl animate-in zoom-in-95 duration-150 sm:p-6",
          size === "wide" ? "max-w-4xl" : "max-w-md",
        )}
        style={{ boxShadow: "var(--card-floating-shadow,var(--card-shadow))" }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[color-mix(in_srgb,var(--text)_9%,transparent)] pb-4">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconClassName}`}
              aria-hidden="true"
            >
              <Icon size={21} weight={iconWeight} />
            </div>
            <h3
              id={titleId}
              className="min-w-0 text-lg font-bold tracking-tight text-(--text)"
            >
              {title}
            </h3>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            className={CONFIRM_CLOSE_BUTTON_CLASS}
            onClick={dismissModal}
            disabled={isPending}
            aria-label="Close dialog"
          >
            <X size={18} weight="bold" />
          </button>
        </div>

        <p
          id={descriptionId}
          className="mt-4 mb-0 text-sm leading-6 text-(--text-secondary)"
        >
          {description}
        </p>

        {children ? (
          <form
            ref={fieldsRef}
            className="mt-4 flex flex-col gap-3"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (!isPending && !confirmDisabled) onConfirm();
            }}
          >
            {children}
            {/* Lets Enter in a field submit the form. */}
            <button type="submit" hidden tabIndex={-1} />
          </form>
        ) : null}

        <div className="mt-6 flex items-center justify-end gap-2.5 max-[480px]:flex-col-reverse">
          {cancelOnly
            ? [cancelButton]
            : cancelEmphasized
              ? [confirmButton, cancelButton]
              : [cancelButton, confirmButton]}
        </div>
      </div>
    </ModalOverlay>,
    document.body,
  );
}
