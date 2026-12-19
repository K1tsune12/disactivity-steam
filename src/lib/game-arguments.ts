import { useSyncExternalStore } from "react"
import type { Executable, Game } from "@/components/game-card"

/**
 * Command lines the user set for a game, by game ID. A game that is not here starts with
 * the arguments Discord lists for its executable. An empty string means "no arguments".
 */
const STORAGE_KEY = "disactivityGameArguments"

function load(): Record<string, string> {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}")
        if (saved && typeof saved === "object") return saved
    } catch {
        // Start fresh
    }
    return {}
}

let current: Record<string, string> = load()
const listeners = new Set<() => void>()

function save(next: Record<string, string>) {
    current = next
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
        // Kept for this session only
    }
    listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/** The user's own arguments for the game, or undefined when it uses Discord's */
export function getGameArguments(gameId: string): string | undefined {
    return current[gameId]
}

export function useGameArguments(gameId: string): string | undefined {
    return useSyncExternalStore(subscribe, () => current[gameId])
}

export function setGameArguments(gameId: string, value: string) {
    save({ ...current, [gameId]: value.trim() })
}

export function resetGameArguments(gameId: string) {
    if (!(gameId in current)) return
    const next = { ...current }
    delete next[gameId]
    save(next)
}

/** The executable the app runs when none is chosen (same order as the backend) */
export function bestExecutable(executables: Executable[]): Executable | undefined {
    const separators = (exe: Executable) => (exe.name.match(/[/\\]/g) || []).length
    return executables
        .filter((exe) => exe.os === "win32" && !exe.name.startsWith(">"))
        .reduce<Executable | undefined>((best, exe) => {
            if (!best) return exe
            const a = [Number(!!exe.is_launcher), separators(exe), exe.name.length]
            const b = [Number(!!best.is_launcher), separators(best), best.name.length]
            for (let i = 0; i < a.length; i++) {
                if (a[i] !== b[i]) return a[i] < b[i] ? exe : best
            }
            return best
        }, undefined)
}

/** The arguments Discord lists for the executable the game starts with ("" when none) */
export function defaultGameArguments(game: Game): string {
    return bestExecutable(game.executables || [])?.arguments ?? ""
}
