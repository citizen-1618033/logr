"use client";

import { toast as sonnerToast, Toaster } from "sonner";

// ─── Public API ──────────────────────────────────────────────────────────────
// Call sites do:  const { toast } = useToast(); toast("Saved", "success")
// Type must stay identical to the old implementation.

type ToastType = "success" | "error" | "info";

function toast(message: string, type?: ToastType) {
  switch (type) {
    case "error":
      sonnerToast.error(message);
      break;
    case "success":
      sonnerToast.success(message);
      break;
    default:
      sonnerToast(message);
  }
}

const toastApi = { toast } as const;

export function useToast() {
  return toastApi;
}

// ─── Provider ────────────────────────────────────────────────────────────────
// Monochrome logr look: white card, hairline border, soft shadow.
// A thin left accent bar marks type: green = success, red = error, muted = info/default.

// `app-portal` exempts the toast from the global square reset: sonner renders
// it at the body, outside the .app-shell subtree, and the reset's !important
// would otherwise beat any rounding utility from a later cascade layer.
//
// `unstyled: true` drops sonner's own CSS, and sonner gates its layout on
// `[data-styled='true']` — so the row lives here: the card is a flex row of
// icon, content and the close button. Sonner renders the close button
// *first*, so it is pushed to the end of the row with `order-last`.
const baseToast =
  "app-portal flex items-center gap-2.5 px-3.5 py-3 !rounded-lg !bg-popover !border !border-(--cal-raised-line) !shadow-dropdown !text-ink !font-[inherit] !text-[13px]";

// The icon wears the type's colour — the same green the accent bar uses.
const successToast = `${baseToast} !border-l-2 !border-l-[color:var(--color-money,#22c55e)] [&_[data-icon]]:text-[color:var(--color-money,#22c55e)]`;
const errorToast   = `${baseToast} !border-l-2 !border-l-red-600 [&_[data-icon]]:text-red-500`;
const infoToast    = `${baseToast} !border-l-2 !border-l-ink`;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <Toaster
        position="bottom-right"
        duration={3000}
        closeButton
        toastOptions={{
          unstyled: true,
          classNames: {
            toast: baseToast,
            title: "text-ink text-sm",
            description: "text-tertiary text-xs",
            icon: "flex size-5 shrink-0 items-center justify-center",
            content: "flex min-w-0 flex-1 flex-col gap-0.5",
            closeButton:
              "order-last shrink-0 rounded p-0.5 !bg-transparent !border-none !text-tertiary hover:!text-ink",
            success: successToast,
            error:   errorToast,
            info:    infoToast,
          },
        }}
      />
    </>
  );
}
