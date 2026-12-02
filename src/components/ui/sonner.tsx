import { useTheme } from "@/lib/theme"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  // The app theme, not the system one (they can differ)
  const theme = useTheme()

  return (
    <Sonner
      theme={theme}
      className="toaster group"
      // Some messages stay open until dismissed (timer end, Discord restart), and a
      // swipe is not obvious with a mouse
      closeButton
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          // Close button on the top right corner (Sonner puts it on the left)
          "--toast-close-button-start": "unset",
          "--toast-close-button-end": "0",
          "--toast-close-button-transform": "translate(35%, -35%)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
          // Sonner paints the action button with the text color (white on dark) and the
          // cancel button grey; use the app colors instead
          actionButton: "bg-primary! text-primary-foreground! hover:bg-primary/85!",
          cancelButton: "bg-muted! text-foreground! hover:bg-muted/70!",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
