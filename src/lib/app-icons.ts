import { useEffect, useState } from "react"

// Discord's detectable games list leaves icon_hash empty for about a quarter of the games
// (Roblox, World of Warcraft, Hearthstone and thousands more), while the app's public RPC
// endpoint still has the icon. Those are fetched when a card shows up, a few at a time,
// and remembered ("" = the app has no icon), so each game is asked about only once.
const CACHE_KEY = "disactivityAppIcons"
const MAX_PARALLEL = 3

function loadCache(): Record<string, string> {
    try {
        const stored = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}")
        if (stored && typeof stored === "object" && !Array.isArray(stored)) return stored
    } catch {
        // Start fresh
    }
    return {}
}

const cache: Record<string, string> = loadCache()
const inFlight = new Map<string, Promise<string | null>>()
/** When an icon could not be read, so a card shown again soon doesn't ask again at once */
const failedAt = new Map<string, number>()
const RETRY_AFTER_MS = 5 * 60 * 1000
const waiting: Array<() => void> = []
let running = 0
let saveTimer: ReturnType<typeof setTimeout> | undefined

function saveSoon() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(cache))
        } catch {
            // The icons are fetched again next time
        }
    }, 1000)
}

async function withSlot<T>(task: () => Promise<T>): Promise<T> {
    if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve))
    running++
    try {
        return await task()
    } finally {
        running--
        // Newest first: the page on screen now, not the ones paged past
        waiting.pop()?.()
    }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** The icon hash, "" when the app has none, null when it couldn't be read (asked again later) */
async function requestIconHash(appId: string): Promise<string | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
        const response = await fetch(`https://discord.com/api/v9/applications/${appId}/rpc`)
        if (response.status === 429) {
            const body = await response.json().catch(() => ({}))
            await sleep(Math.min(10, Number(body?.retry_after) || 2) * 1000)
            continue
        }
        if (response.status === 404) return ""
        if (!response.ok) return null
        const app = await response.json()
        return typeof app?.icon === "string" ? app.icon : ""
    }
    return null
}

function fetchIconHash(appId: string): Promise<string | null> {
    if (appId in cache) return Promise.resolve(cache[appId])
    if (Date.now() - (failedAt.get(appId) ?? 0) < RETRY_AFTER_MS) return Promise.resolve(null)
    let promise = inFlight.get(appId)
    if (!promise) {
        promise = withSlot(() => requestIconHash(appId))
            .catch(() => null)
            .then((hash) => {
                inFlight.delete(appId)
                if (hash !== null) {
                    cache[appId] = hash
                    saveSoon()
                } else {
                    failedAt.set(appId, Date.now())
                }
                return hash
            })
        inFlight.set(appId, promise)
    }
    return promise
}

/** The game's icon hash: from the games list, or fetched from Discord when the list has none */
export function useIconHash(appId: string, listedHash: string | null | undefined): string | null {
    const [hash, setHash] = useState<string | null>(listedHash || cache[appId] || null)

    useEffect(() => {
        if (listedHash) {
            setHash(listedHash)
            return
        }
        if (appId in cache) {
            setHash(cache[appId] || null)
            return
        }
        let alive = true
        fetchIconHash(appId).then((fetched) => {
            if (alive) setHash(fetched || null)
        })
        return () => {
            alive = false
        }
    }, [appId, listedHash])

    return hash
}
