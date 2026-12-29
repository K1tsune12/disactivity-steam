import { invoke } from "@tauri-apps/api/core"
import type { i18n as I18n } from "i18next"

/** Whether a hidden window can be opened again from the tray (not in Steam's Game Mode) */
export const trayAvailable = () => invoke<boolean>("tray_available").catch(() => false)

/** Keeps the interface readable in Steam's Game Mode, whatever the size of the screen */
export function followGameModeSize() {
    const style = document.head.appendChild(document.createElement("style"))
    const fit = () =>
        void invoke<number>("fit_game_mode").then((zoom) => {
            // WebKitGTK applies the zoom twice to the lines of the icons
            style.textContent = zoom === 1 ? "" : `.lucide { stroke-width: ${2 / zoom}px }`
        }).catch(() => {})
    window.addEventListener("resize", fit)
    fit()
}

/** Resolves once Discord is open, or after five minutes */
export const waitForDiscord = () => invoke<boolean>("wait_for_discord").catch(() => false)

/** Text of an error from the backend, translated when it is one the user has to act on */
export function linuxErrorText(error: unknown, t: I18n["t"]): string {
    return `${error}` === "discord_closed" ? t("linux.discordClosed") : `${error}`
}
