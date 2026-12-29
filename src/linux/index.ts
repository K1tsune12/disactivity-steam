import { invoke } from "@tauri-apps/api/core"
import type { i18n as I18n } from "i18next"

/** Whether a hidden window can be opened again from the tray (not in Steam's Game Mode) */
export const trayAvailable = () => invoke<boolean>("tray_available").catch(() => false)

// The interface is measured in rem, so a larger base size scales it. The zoom of WebKitGTK
// does not work for this: it draws thick icons and picks the layout of a narrow window.
// These are the few sizes in pixels.
const largerInterface = (scale: number) => `
    html { font-size: ${16 * scale}px }
    .text-\\[10px\\] { font-size: 0.625rem }
    .text-\\[8px\\] { font-size: 0.5rem }
    [data-sonner-toaster] { --width: 22.25rem !important }
    [data-sonner-toast] { font-size: 0.8125rem !important }
`

/** Keeps the interface readable in Steam's Game Mode, whatever the size of the screen */
export function followGameModeSize() {
    const style = document.head.appendChild(document.createElement("style"))
    const fit = () =>
        void invoke<number>("game_mode_scale")
            .then((scale) => {
                style.textContent = scale > 1 ? largerInterface(scale) : ""
            })
            .catch(() => {})
    window.addEventListener("resize", fit)
    fit()
}

/** Resolves once Discord is open, or after five minutes */
export const waitForDiscord = () => invoke<boolean>("wait_for_discord").catch(() => false)

/** Text of an error from the backend, translated when it is one the user has to act on */
export function linuxErrorText(error: unknown, t: I18n["t"]): string {
    return `${error}` === "discord_closed" ? t("linux.discordClosed") : `${error}`
}
