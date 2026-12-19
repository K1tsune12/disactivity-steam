import { useSyncExternalStore } from "react"
import { DEFAULT_SOUND } from "@/lib/sound"

export type TimerEndAction = "none" | "stop" | "stopAndClose"
export type QueueEndAction = "none" | "close"

export interface AppSettings {
    /** Show the quest progress bar on running games */
    questTimerEnabled: boolean
    /** Selected quest timer length, from QUEST_TIMER_OPTIONS or customTimerOptions */
    questTimerMinutes: number
    /** Timer lengths added by the user, saved and listed after the built-in ones */
    customTimerOptions: number[]
    /** Windows notification when the quest timer ends */
    notifyOnTimerEnd: boolean
    /** Play a sound when the quest timer ends */
    soundOnTimerEnd: boolean
    /** A preset file from C:\Windows\Media or the full path of a .wav picked by the user */
    timerSound: string
    timerEndAction: TimerEndAction
    /** Minutes used by the "close Disactivity after" schedule */
    autoCloseMinutes: number
    /** Keep the fake game windows out of the taskbar and Alt+Tab */
    hideGameWindows: boolean
    /** The close button hides the app to the system tray instead of quitting */
    closeToTray: boolean
    /** Look for a new version once when the app opens and offer to install it */
    checkUpdatesOnStart: boolean
    /** Queue mode: games run one after another (see lib/queue.ts). Off, nothing of it
     *  is shown or runs. */
    queueEnabled: boolean
    /** How long each queued game runs */
    queueMinutes: number
    /** Pause between two queued games (0 = start the next one right away) */
    queueBreakMinutes: number
    queueEndAction: QueueEndAction
    /** Start the queue when Windows opens the app at sign-in (needs autostart) */
    startQueueAtLogin: boolean
    /** The Running and Favorites sections of the game list are folded to their header */
    runningCollapsed: boolean
    favoritesCollapsed: boolean
    /** Time (ms) when the app closes itself. Only for this session: kept in
     *  sessionStorage, which survives a page reload but not closing the app */
    autoCloseAt: number | null
}

export const QUEST_TIMER_OPTIONS = [15, 30, 45, 60]
export const MAX_MINUTES = 24 * 60

const STORAGE_KEY = "disactivitySettings"
const AUTO_CLOSE_KEY = "disactivityAutoCloseAt"
const DEFAULT_SETTINGS: AppSettings = {
    questTimerEnabled: true,
    questTimerMinutes: 15,
    customTimerOptions: [],
    notifyOnTimerEnd: true,
    soundOnTimerEnd: true,
    timerSound: DEFAULT_SOUND,
    timerEndAction: "none",
    autoCloseMinutes: 60,
    hideGameWindows: false,
    closeToTray: false,
    checkUpdatesOnStart: true,
    queueEnabled: false,
    queueMinutes: 15,
    queueBreakMinutes: 0,
    queueEndAction: "none",
    startQueueAtLogin: false,
    runningCollapsed: false,
    favoritesCollapsed: false,
    autoCloseAt: null,
}

function readAutoCloseAt(): number | null {
    try {
        const value = Number(sessionStorage.getItem(AUTO_CLOSE_KEY))
        return value > 0 ? value : null
    } catch {
        return null
    }
}

function readSettings(): AppSettings {
    const autoCloseAt = readAutoCloseAt()
    try {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (raw) {
            const saved = JSON.parse(raw)
            // Older test builds stored a boolean instead of the action
            if (saved.stopOnTimerEnd && !saved.timerEndAction) saved.timerEndAction = "stop"
            delete saved.stopOnTimerEnd
            return { ...DEFAULT_SETTINGS, ...saved, autoCloseAt }
        }
    } catch {
        // Storage unavailable or corrupted: fall back to the defaults
    }
    return { ...DEFAULT_SETTINGS, autoCloseAt }
}

let current = readSettings()
const listeners = new Set<() => void>()

export function getSettings(): AppSettings {
    return current
}

export function setSettings(update: Partial<AppSettings>) {
    current = { ...current, ...update }
    try {
        const persisted: Partial<AppSettings> = { ...current }
        delete persisted.autoCloseAt
        localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted))
    } catch {
        // Keep the setting for this session even if it cannot be saved
    }
    try {
        if (current.autoCloseAt === null) {
            sessionStorage.removeItem(AUTO_CLOSE_KEY)
        } else {
            sessionStorage.setItem(AUTO_CLOSE_KEY, String(current.autoCloseAt))
        }
    } catch {
        // Only matters after a page reload
    }
    listeners.forEach((listener) => listener())
}

// One subscribe function for every component: a new one per render makes React
// unsubscribe and subscribe again each time
function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

export function useSettings(): AppSettings {
    return useSyncExternalStore(
        subscribe,
        () => current
    )
}

/** Add a user timer length to the saved list and select it */
export function addCustomTimerOption(minutes: number) {
    const options = current.customTimerOptions
    const customTimerOptions = QUEST_TIMER_OPTIONS.includes(minutes) || options.includes(minutes)
        ? options
        : [...options, minutes].sort((a, b) => a - b)
    setSettings({ customTimerOptions, questTimerMinutes: minutes })
}

/** Remove a user timer length; if it was selected, go back to the default */
export function removeCustomTimerOption(minutes: number) {
    setSettings({
        customTimerOptions: current.customTimerOptions.filter((m) => m !== minutes),
        questTimerMinutes: current.questTimerMinutes === minutes ? DEFAULT_SETTINGS.questTimerMinutes : current.questTimerMinutes,
    })
}

/** Parse a minutes field, keeping it between `min` (1 by default) and MAX_MINUTES */
export function parseMinutes(value: string, min = 1): number | null {
    if (value.trim() === "") return null
    const minutes = Math.round(Number(value))
    if (!Number.isFinite(minutes) || minutes < min) return null
    return Math.min(minutes, MAX_MINUTES)
}
