import { invoke } from "@tauri-apps/api/core"
import type { i18n as I18n } from "i18next"

/** Whether a hidden window can be opened again from the tray (not in Steam's Game Mode) */
export const trayAvailable = () => invoke<boolean>("tray_available").catch(() => false)

/** Resolves once Discord is open, or after five minutes */
export const waitForDiscord = () => invoke<boolean>("wait_for_discord").catch(() => false)

/** Text of an error from the backend, translated when it is one the user has to act on */
export function linuxErrorText(error: unknown, t: I18n["t"]): string {
    return `${error}` === "discord_closed" ? t("linux.discordClosed") : `${error}`
}
