"use client"

import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { invoke } from "@tauri-apps/api/core"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"
import { Toaster } from "@/components/ui/sonner"
import { Search, RefreshCw, Gamepad2, Loader2, Star, Filter, Play, ChevronDown } from "lucide-react"
import { exit } from "@tauri-apps/plugin-process"
import { listen } from "@tauri-apps/api/event"
import { getCurrentWindow, UserAttentionType } from "@tauri-apps/api/window"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { getGameArguments } from "@/lib/game-arguments"
import { getSettings, setSettings, useSettings } from "@/lib/settings"
import { playSound } from "@/lib/sound"
import { Translated, type TextKey } from "@/components/translated"
import { GameCard, getSteamAppIds, isSteamOnly, type Game } from "@/components/game-card"
import { TitleBar } from "@/components/title-bar"
import { SettingsPanel, type SettingsTab } from "@/components/settings-panel"
import { QueuePanel } from "@/components/queue-panel"
import { useQueueRunner } from "@/hooks/use-queue-runner"
import { getActiveList, getQueue, toggleQueued, useQueue } from "@/lib/queue"
import { Separator } from "@/components/ui/separator"
import { ScrollArea } from "@/components/ui/scroll-area"
import { linuxErrorText, waitForDiscord } from "@/linux"
import { IS_LINUX } from "@/linux/platform"
import {
    Pagination,
    PaginationContent,
    PaginationItem,
    PaginationLink,
    PaginationNext,
    PaginationPrevious,
    PaginationEllipsis,
} from "@/components/ui/pagination"

interface FetchGamesResponse {
    games: Game[]
    from_cache: boolean
    /** Why the download failed (a short code, see describeFetchError), when an expired
     *  cache from `cached_at` was used instead */
    fetch_error: string | null
    cached_at: number | null
}

interface StartGameResponse {
    path: string
    needs_discord_restart: boolean
    started_at: number
}

interface RunningGameInfo {
    id: string
    started_at: number
}

// Timer ends already handled (game id -> start time), kept across a page reload and across
// an app restart that takes the running games over, so the same run isn't notified or
// stopped twice. A taken-over game's start time comes from Windows and can differ from the
// one the old app recorded by a few milliseconds, hence the tolerance.
const TIMER_HANDLED_KEY = "disactivityTimerHandled"
const SAME_RUN_TOLERANCE_MS = 60 * 1000

function readTimerHandled(): Map<string, number> {
    try {
        const stored = JSON.parse(localStorage.getItem(TIMER_HANDLED_KEY) || "{}")
        if (stored && typeof stored === "object" && !Array.isArray(stored)) {
            return new Map(Object.entries(stored).filter((entry): entry is [string, number] => typeof entry[1] === "number"))
        }
    } catch {
        // Start fresh
    }
    return new Map()
}

function saveTimerHandled(handled: Map<string, number>) {
    try {
        localStorage.setItem(TIMER_HANDLED_KEY, JSON.stringify(Object.fromEntries(handled)))
    } catch {
        // Only matters after a reload or restart
    }
}

function wasTimerHandled(handled: Map<string, number>, gameId: string, startTime: number) {
    const handledStart = handled.get(gameId)
    return handledStart !== undefined && Math.abs(handledStart - startTime) < SAME_RUN_TOLERANCE_MS
}

// "Restart the time" on a running game: game id -> the run's real start time and when its
// time was restarted. Kept across a page reload and a takeover after an app restart, with
// the same tolerance as above to tell that run apart from a later one of the same game.
const TIMER_RESETS_KEY = "disactivityTimerResets"

interface TimerReset {
    startedAt: number
    resetAt: number
}

function readTimerResets(): Map<string, TimerReset> {
    try {
        const stored = JSON.parse(localStorage.getItem(TIMER_RESETS_KEY) || "{}")
        if (stored && typeof stored === "object" && !Array.isArray(stored)) {
            return new Map(
                Object.entries(stored).filter(
                    (entry): entry is [string, TimerReset] =>
                        typeof (entry[1] as TimerReset)?.startedAt === "number" && typeof (entry[1] as TimerReset)?.resetAt === "number"
                )
            )
        }
    } catch {
        // Start fresh
    }
    return new Map()
}

function saveTimerResets(resets: Map<string, TimerReset>) {
    try {
        localStorage.setItem(TIMER_RESETS_KEY, JSON.stringify(Object.fromEntries(resets)))
    } catch {
        // Only matters after a reload or restart
    }
}

// How often the running games are checked against the backend, to drop games whose
// process ended outside the app (killed in Task Manager, crashed)
const RUNNING_SYNC_INTERVAL_MS = 10000

// Set once the sign-in launch was handled (window hidden, queue started), so a page
// reload doesn't do it again
const LOGIN_HANDLED_KEY = "disactivityLoginHandled"

/** Clicks in the tray menu that the window handles (see update_tray_menu in lib.rs) */
interface TrayAction {
    action: "start" | "stop" | "queue"
    game_id: string
}

// A Steam store or community link, or a steam:// link, searches for that Steam app
const STEAM_LINK = /(?:store\.steampowered\.com|steamcommunity\.com)\/app\/(\d+)|steam:\/\/[a-z/]*?\/(\d+)/i

function parseSearchTerm(term: string): { text: string } | { steamAppId: string } {
    const match = term.match(STEAM_LINK)
    return match ? { steamAppId: match[1] || match[2] } : { text: term }
}

/** A callback that never changes identity but always runs the latest version, so the
 *  memoized game cards don't all re-render whenever the app re-renders */
function useStableCallback<Args extends unknown[], Result>(fn: (...args: Args) => Result) {
    const ref = useRef(fn)
    useLayoutEffect(() => {
        ref.current = fn
    })
    return useCallback((...args: Args) => ref.current(...args), [])
}

/** A titled group of game cards above the main list. Clicking the header folds it to
 *  just the header; the choice is saved by the caller. */
function ListSection({
    id,
    icon,
    title,
    count,
    collapsed,
    onToggle,
    children,
}: {
    id: string
    icon: ReactNode
    title: string
    count: number
    collapsed: boolean
    onToggle: () => void
    children: ReactNode
}) {
    const contentId = `section-${id}`
    return (
        <section className="mb-4" data-section={id}>
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={!collapsed}
                aria-controls={contentId}
                className="group flex w-full items-center gap-2 mb-2 rounded-md px-1 -mx-1 py-0.5 text-left hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
                {icon}
                <h2 className="text-sm font-semibold text-foreground">{title}</h2>
                <span className="text-xs text-muted-foreground">({count})</span>
                <ChevronDown
                    className={`ml-auto h-4 w-4 text-muted-foreground transition-transform group-hover:text-foreground ${collapsed ? "-rotate-90" : ""}`}
                />
            </button>
            {!collapsed && (
                <div id={contentId} className="space-y-1">
                    {children}
                </div>
            )}
            <Separator className="my-4" />
        </section>
    )
}

export default function GameLauncher() {
    const { t, i18n } = useTranslation()
    const [searchQuery, setSearchQuery] = useState("")
    // Filtering ~20k games on every key press makes typing stutter; wait for a pause
    const [debouncedQuery, setDebouncedQuery] = useState("")
    useEffect(() => {
        const timeout = setTimeout(() => setDebouncedQuery(searchQuery), 150)
        return () => clearTimeout(timeout)
    }, [searchQuery])
    const [steamOnlyFilter, setSteamOnlyFilter] = useState(false)
    const [settingsOpen, setSettingsOpen] = useState(false)
    const [settingsTab, setSettingsTab] = useState<SettingsTab>("general")
    const settings = useSettings()
    const [games, setGames] = useState<Game[]>([])
    const gamesById = useMemo(() => new Map(games.map((game) => [game.id, game])), [games])
    const [currentPage, setCurrentPage] = useState(1)
    const [isLoading, setIsLoading] = useState(true)
    const [isRefreshing, setIsRefreshing] = useState(false)
    const [runningGames, setRunningGames] = useState<Set<string>>(new Set())
    const [loadingGames, setLoadingGames] = useState<Set<string>>(new Set())
    const [favorites, setFavorites] = useState<Set<string>>(new Set())
    const [gameStartTimes, setGameStartTimes] = useState<Map<string, number>>(new Map())
    const [timerResets, setTimerResets] = useState<Map<string, TimerReset>>(readTimerResets)
    // Where each running game's time counts from: its start, or when its time was restarted.
    // The quest timer, the cards and the title bar use it; the queue keeps the real start.
    const timerStartTimes = useMemo(() => {
        const map = new Map<string, number>()
        gameStartTimes.forEach((startedAt, gameId) => {
            const reset = timerResets.get(gameId)
            map.set(gameId, reset && Math.abs(reset.startedAt - startedAt) < SAME_RUN_TOLERANCE_MS ? reset.resetAt : startedAt)
        })
        return map
    }, [gameStartTimes, timerResets])
    // The running games were read from the backend once (they survive a page reload)
    const [runningSynced, setRunningSynced] = useState(false)
    const mainRef = useRef<HTMLElement>(null)
    const ITEMS_PER_PAGE = 50

    // fetch_games reports download failures as short codes (fetch_error_code in lib.rs)
    const describeFetchError = (error: unknown): string => {
        const code = String(error)
        if (code === "network") return t("toast.fetchError.network")
        if (code === "timeout") return t("toast.fetchError.timeout")
        if (code === "parse") return t("toast.fetchError.parse")
        if (code.startsWith("status:")) return t("toast.fetchError.status", { status: code.slice("status:".length) })
        return code
    }

    const fetchGames = async (forceRefresh: boolean = false) => {
        try {
            if (forceRefresh) {
                setIsRefreshing(true)
            } else {
                setIsLoading(true)
            }

            const response = await invoke<FetchGamesResponse>("fetch_games", { forceRefresh })
            setGames(response.games)
            setCurrentPage(1)

            if (forceRefresh) {
                toast.success(t("toast.refreshed.title"), {
                    description: t("toast.refreshed.description", { count: response.games.length }),
                })
            } else if (response.fetch_error) {
                const date = response.cached_at
                    ? new Date(response.cached_at).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" })
                    : "?"
                toast.warning(t("toast.offline.title"), {
                    description: t("toast.offline.description", {
                        count: response.games.length,
                        date,
                        error: describeFetchError(response.fetch_error),
                    }),
                    duration: 10000,
                })
            } else if (response.from_cache) {
                toast.info(t("toast.loadedFromCache.title"), {
                    description: t("toast.loadedFromCache.description", { count: response.games.length }),
                })
            }
        } catch (error) {
            if (forceRefresh && games.length > 0) {
                // The list on screen stays; say so instead of a bare error
                toast.warning(t("toast.error.title"), {
                    description: t("toast.offline.refreshFailed", { error: describeFetchError(error) }),
                    duration: 10000,
                })
            } else {
                toast.error(t("toast.error.title"), {
                    description: t("toast.error.fetchFailed", { error: describeFetchError(error) }),
                })
            }
        } finally {
            setIsLoading(false)
            setIsRefreshing(false)
        }
    }

    const fetchFavorites = async () => {
        try {
            const favs = await invoke<string[]>("get_favorites")
            setFavorites(new Set(favs))
        } catch (error) {
            console.error("Failed to load favorites:", error)
        }
    }

    // The games keep running in the backend when the page reloads, so the list of running
    // games and their start times always comes from there. Bumped on every start and
    // stop, so a sync answer that was sent before one of them is thrown away. Resolves to
    // false when that happened (the running games were not updated).
    const runningVersion = useRef(0)
    // Games being stopped right now: the backend drops them before their stop returns,
    // which is no reason to report them as closed outside the app
    const stoppingIds = useRef(new Set<string>())
    /** Apply a get_running_games answer read at `version`; false if it came too late */
    const applyRunningGames = useStableCallback((running: RunningGameInfo[], version: number): boolean => {
        if (version !== runningVersion.current) return false

        // Games shown as running that the backend dropped: their process ended outside
        // the app (Task Manager, crash), so Discord no longer sees them
        const backendIds = new Set(running.map((game) => game.id))
        runningGames.forEach((gameId) => {
            if (backendIds.has(gameId) || stoppingIds.current.has(gameId)) return
            const name = gamesById.get(gameId)?.name || gameId
            notify(name, { key: "notifications.gameEnded.body" }).catch(console.error)
        })

        setRunningGames((prev) =>
            prev.size === running.length && running.every((game) => prev.has(game.id))
                ? prev
                : new Set(running.map((game) => game.id))
        )
        setGameStartTimes((prev) =>
            prev.size === running.length && running.every((game) => prev.get(game.id) === game.started_at)
                ? prev
                : new Map(running.map((game) => [game.id, game.started_at]))
        )
        return true
    })
    const syncRunningGames = useStableCallback(async (): Promise<boolean> => {
        const version = runningVersion.current
        const running = await invoke<RunningGameInfo[]>("get_running_games")
        return applyRunningGames(running, version)
    })

    useEffect(() => {
        fetchGames().catch(console.error)
        fetchFavorites().catch(console.error)
        // Until the running games are known the queue waits (see useQueueRunner `ready`),
        // so a failed read is retried instead of being taken for "nothing running". So is a
        // read thrown away because a game started or stopped meanwhile.
        let cancelled = false
        const syncUntilKnown = async () => {
            while (!cancelled) {
                try {
                    if (await syncRunningGames()) {
                        setRunningSynced(true)
                        return
                    }
                } catch (error) {
                    console.error("Failed to read the running games:", error)
                    await new Promise((resolve) => setTimeout(resolve, 2000))
                }
            }
        }
        void syncUntilKnown()
        return () => {
            cancelled = true
        }
    }, [])

    const hasRunningGames = runningGames.size > 0
    useEffect(() => {
        if (!hasRunningGames) return
        const interval = setInterval(() => syncRunningGames().catch(console.error), RUNNING_SYNC_INTERVAL_MS)
        return () => clearInterval(interval)
    }, [hasRunningGames])

    // Discord only rereads the Steam library list on startup
    const showDiscordRestartToast = (description: TextKey) => {
        toast.warning(<Translated text={{ key: "toast.discordRestartNeeded.title" }} />, {
            description: <Translated text={description} />,
            duration: Infinity,
            action: {
                label: <Translated text={{ key: "actions.restartDiscord" }} />,
                onClick: () => {
                    invoke("restart_discord").catch((error) =>
                        toast.error(t("toast.error.title"), { description: `${error}` })
                    )
                },
            },
        })
    }

    // Favorite Steam-only games keep a fake Steam install while the app is open, so one
    // Discord restart is enough for all of them
    const registerSteamFavorites = async (favoriteGames: Game[]) => {
        const steamGames = favoriteGames.filter(isSteamOnly)
        if (steamGames.length === 0) return
        try {
            const needsRestart = await invoke<boolean>("register_steam_favorites", {
                games: steamGames.map((game) => ({
                    id: game.id,
                    name: game.name,
                    steam_app_ids: getSteamAppIds(game),
                })),
            })
            if (needsRestart) {
                showDiscordRestartToast({ key: "toast.discordRestartNeeded.favorites", values: { count: steamGames.length } })
            }
        } catch (error) {
            toast.error(t("toast.error.title"), { description: `${error}` })
        }
    }

    const steamFavoritesRegistered = useRef(false)
    useEffect(() => {
        if (steamFavoritesRegistered.current || games.length === 0 || favorites.size === 0) return
        steamFavoritesRegistered.current = true
        registerSteamFavorites(games.filter((game) => favorites.has(game.id))).catch(console.error)
    }, [games, favorites])

    // Lowercased name, ID, aliases and Steam app IDs of every game, built once per list
    // instead of on every search. A line break keeps a term from matching across two fields.
    const searchIndex = useMemo(
        () =>
            games.map((game) => {
                const steamAppIds = getSteamAppIds(game)
                return {
                    text: [game.name, game.id, ...(game.aliases || []), ...steamAppIds].join("\n").toLowerCase(),
                    steamAppIds,
                    steamOnly: isSteamOnly(game),
                }
            }),
        [games]
    )

    const filteredGames = useMemo(() => {
        const terms = debouncedQuery
            .toLowerCase()
            .split(",")
            .map((term) => term.trim())
            .filter(Boolean)
            .map(parseSearchTerm)
        if (terms.length === 0 && !steamOnlyFilter) return games

        return games.filter((_, index) => {
            const entry = searchIndex[index]
            if (steamOnlyFilter && !entry.steamOnly) return false
            return (
                terms.length === 0 ||
                terms.some((term) =>
                    "steamAppId" in term ? entry.steamAppIds.includes(term.steamAppId) : entry.text.includes(term.text)
                )
            )
        })
    }, [debouncedQuery, games, searchIndex, steamOnlyFilter])

    useEffect(() => {
        setCurrentPage(1)
    }, [debouncedQuery, steamOnlyFilter])

    const handleRefresh = () => {
        setSearchQuery("")
        fetchGames(true).catch(console.error)
    }

    /** Resolves to the game's start time, or null if it did not start (used by the queue) */
    const handleStartGame = useStableCallback(async (game: Game, selectedExecutable?: string, useSteam: boolean = false): Promise<number | null> => {
        const steamAppIds = getSteamAppIds(game)
        if (!useSteam && (!game.executables || game.executables.length === 0)) {
            toast.error(t("toast.cannotStartGame.title"), {
                description: t("toast.cannotStartGame.noExecutables"),
            })
            return null
        }

        setLoadingGames((prev) => new Set(prev).add(game.id))

        try {
            const response = await invoke<StartGameResponse>("start_game", {
                gameId: game.id,
                gameName: game.name,
                executables: game.executables || [],
                selectedExecutable: selectedExecutable || null,
                // The user's own command line for the game; null uses Discord's
                arguments: useSteam ? null : (getGameArguments(game.id) ?? null),
                steamAppIds,
                useSteam,
                hideWindow: getSettings().hideGameWindows,
            })

            runningVersion.current++
            setRunningGames((prev) => new Set(prev).add(game.id))
            setGameStartTimes((prev) => new Map(prev).set(game.id, response.started_at))
            toast.success(t("toast.gameStarted.title"), {
                description: t("toast.gameStarted.description", { name: game.name }),
            })

            if (response.needs_discord_restart) {
                showDiscordRestartToast({ key: "toast.discordRestartNeeded.description", values: { name: game.name } })
            }
            return response.started_at
        } catch (error) {
            toast.error(t("toast.failedToStartGame.title"), {
                description: IS_LINUX ? linuxErrorText(error, t) : `${error}`,
            })
            return null
        } finally {
            setLoadingGames((prev) => {
                const next = new Set(prev)
                next.delete(game.id)
                return next
            })
        }
    })

    /** Resolves to false if the backend could not stop the game (an error message was shown) */
    const handleStopGame = useStableCallback(async (gameId: string): Promise<boolean> => {
        const game = gamesById.get(gameId)
        setLoadingGames((prev) => new Set(prev).add(gameId))
        stoppingIds.current.add(gameId)

        try {
            // A sync already on its way may still list the game: thrown away
            runningVersion.current++
            await invoke("stop_game", { gameId })

            runningVersion.current++
            setRunningGames((prev) => {
                const next = new Set(prev)
                next.delete(gameId)
                return next
            })
            setGameStartTimes((prev) => {
                const next = new Map(prev)
                next.delete(gameId)
                return next
            })
            toast.success(t("toast.gameStopped.title"), {
                description: t("toast.gameStopped.description", { name: game?.name || "Game" }),
            })
            return true
        } catch (error) {
            toast.error(t("toast.failedToStopGame.title"), {
                description: `${error}`,
            })
            return false
        } finally {
            stoppingIds.current.delete(gameId)
            setLoadingGames((prev) => {
                const next = new Set(prev)
                next.delete(gameId)
                return next
            })
        }
    })

    // Windows notification, plus an in-app message and a flashing taskbar icon in case
    // notifications are turned off (Focus assist, or disabled for the app)
    // The title is a game name or a translation key. The in-app message stays open and
    // follows language changes; the Windows notification is sent in the current language.
    const notify = async (title: string | TextKey, body: TextKey) => {
        const titleText = typeof title === "string" ? title : <Translated text={title} />
        toast.info(titleText, { description: <Translated text={body} />, duration: Infinity })
        getCurrentWindow().requestUserAttention(UserAttentionType.Informational).catch(console.error)
        await invoke("show_notification", {
            title: typeof title === "string" ? title : t(title.key, title.values ?? {}),
            body: t(body.key, body.values ?? {}),
        })
    }

    // Closing exits the app for real (not to the tray); the backend cleans up on exit
    const closeApp = async (title: string | TextKey, reason: TextKey) => {
        await notify(title, reason).catch(console.error)
        await exit(0)
    }

    // Quest timer end: notify, then stop the game and maybe close the app, once per run.
    // `notifyOnly` for a game the queue started and is playing: the queue decides when it
    // stops, so the timer's stop or close action would cut its turn short. While a queue
    // runs, the app is never closed by a timer (the queue has its own end action).
    const timerHandled = useRef<Map<string, number>>(readTimerHandled())
    const handleTimerEnd = useStableCallback(async (gameId: string, notifyOnly: boolean) => {
        const current = getSettings()
        if (current.soundOnTimerEnd) {
            playSound(current.timerSound).catch(console.error)
        }
        const name = gamesById.get(gameId)?.name || "Game"
        const minutes = current.questTimerMinutes

        if (current.timerEndAction === "none" || notifyOnly) {
            if (current.notifyOnTimerEnd) {
                await notify(name, { key: "notifications.timerEnd.body", values: { count: minutes } })
            }
            return
        }

        await handleStopGame(gameId)
        const stillRunning = await invoke<RunningGameInfo[]>("get_running_games")
        if (current.timerEndAction === "stopAndClose" && stillRunning.length === 0 && !getQueue().run) {
            await closeApp(name, { key: "notifications.appClosed.timerEnd", values: { count: minutes } })
        } else if (current.notifyOnTimerEnd) {
            await notify(name, { key: "notifications.timerEnd.stopped", values: { count: minutes } })
        }
    })

    useEffect(() => {
        if (!settings.questTimerEnabled || timerStartTimes.size === 0) return
        const timerMs = settings.questTimerMinutes * 60 * 1000
        const interval = setInterval(() => {
            const queueRun = getQueue().run
            timerStartTimes.forEach((startTime, gameId) => {
                if (Date.now() - startTime < timerMs || wasTimerHandled(timerHandled.current, gameId, startTime)) return
                // Keep only the games still running, so the stored list doesn't grow
                for (const id of [...timerHandled.current.keys()]) {
                    if (!timerStartTimes.has(id)) timerHandled.current.delete(id)
                }
                timerHandled.current.set(gameId, startTime)
                saveTimerHandled(timerHandled.current)
                // A game that was already running when its turn came keeps its timer action
                const playedByQueue =
                    queueRun?.phase === "playing" && queueRun.gameId === gameId && queueRun.startedByQueue
                handleTimerEnd(gameId, playedByQueue).catch(console.error)
            })
        }, 5000)
        return () => clearInterval(interval)
    }, [settings.questTimerEnabled, settings.questTimerMinutes, timerStartTimes])

    // "Close Disactivity after" schedule, independent from the games
    useEffect(() => {
        if (settings.autoCloseAt === null) return
        const closeAt = settings.autoCloseAt
        const interval = setInterval(() => {
            if (Date.now() >= closeAt) {
                clearInterval(interval)
                closeApp(
                    { key: "notifications.appClosed.title" },
                    { key: "notifications.appClosed.scheduled", values: { count: settings.autoCloseMinutes } }
                ).catch(console.error)
            }
        }, 5000)
        return () => clearInterval(interval)
    }, [settings.autoCloseAt, settings.autoCloseMinutes])

    // Starts the game's time over from zero. The game keeps running: Discord keeps the
    // progress it already counted, only the app's timer and its end action start again.
    const handleResetTimer = useStableCallback((gameId: string) => {
        const startedAt = gameStartTimes.get(gameId)
        if (startedAt === undefined) return
        const next = new Map([...timerResets].filter(([id]) => gameStartTimes.has(id)))
        next.set(gameId, { startedAt, resetAt: Date.now() })
        saveTimerResets(next)
        setTimerResets(next)
        const name = gamesById.get(gameId)?.name || gameId
        toast.success(t("toast.timerReset.title"), {
            description: t("toast.timerReset.description", { name }),
        })
    })

    const handleToggleFavorite = useStableCallback(async (gameId: string) => {
        try {
            const isFavorite = await invoke<boolean>("toggle_favorite", { gameId })
            setFavorites((prev) => {
                const next = new Set(prev)
                if (isFavorite) {
                    next.add(gameId)
                } else {
                    next.delete(gameId)
                }
                return next
            })
            const game = gamesById.get(gameId)
            toast.success(isFavorite ? t("toast.addedToFavorites.title") : t("toast.removedFromFavorites.title"), {
                description: game?.name || gameId,
            })

            if (game && isSteamOnly(game)) {
                if (isFavorite) {
                    await registerSteamFavorites([game])
                } else {
                    await invoke("unregister_steam_favorite", { gameId })
                }
            }
        } catch (error) {
            toast.error(t("toast.failedToUpdateFavorites.title"), {
                description: `${error}`,
            })
        }
    })

    // Starts a game the way a click on its Run button does
    const startGameDefault = useStableCallback((game: Game) => handleStartGame(game, undefined, isSteamOnly(game)))

    // Queue mode: saved lists played one game after another (lib/queue.ts)
    const queue = useQueue()
    const activeQueueList = queue.lists.find((list) => list.id === queue.activeListId) ?? queue.lists[0]
    const queuePositions = useMemo(
        () => new Map(activeQueueList.items.map((gameId, index) => [gameId, index + 1])),
        [activeQueueList]
    )
    // An empty games list (download failed with no saved list) would make the queue skip
    // every game and report it finished, so it waits for the list too
    const queueReady = !isLoading && runningSynced && games.length > 0

    const handleQueueFinished = useStableCallback(async (played: number) => {
        if (played === 0) {
            // Every game was missing or failed to start (each failure already showed why)
            await notify({ key: "queue.notifications.stoppedTitle" }, { key: "queue.notifications.nothingStarted" })
            return
        }
        const current = getSettings()
        if (current.soundOnTimerEnd) playSound(current.timerSound).catch(console.error)
        const stillRunning = await invoke<RunningGameInfo[]>("get_running_games")
        if (current.queueEndAction === "close" && stillRunning.length === 0) {
            await closeApp({ key: "queue.notifications.title" }, { key: "queue.notifications.finishedClosing" })
        } else {
            await notify({ key: "queue.notifications.title" }, { key: "queue.notifications.finished" })
        }
    })

    const queueControls = useQueueRunner({
        enabled: settings.queueEnabled,
        ready: queueReady,
        games,
        runningGames,
        loadingGames,
        gameStartTimes,
        startGame: startGameDefault,
        stopGame: handleStopGame,
        refreshRunning: async () => {
            const version = runningVersion.current
            const running = await invoke<RunningGameInfo[]>("get_running_games")
            applyRunningGames(running, version)
            return new Map(running.map((game) => [game.id, game.started_at]))
        },
        onFinished: (played) => void handleQueueFinished(played).catch(console.error),
        onStopFailed: (gameId) => {
            const name = gamesById.get(gameId)?.name ?? gameId
            notify({ key: "queue.notifications.stoppedTitle" }, { key: "queue.notifications.stopFailed", values: { name } }).catch(
                console.error
            )
        },
    })

    const closeSettings = useCallback(() => setSettingsOpen(false), [])
    const openSettings = (tab: SettingsTab) => {
        setSettingsTab(tab)
        setSettingsOpen(true)
    }

    // Started by Windows at sign-in: stay in the tray, and start the queue if asked to
    const [startQueueOnLogin, setStartQueueOnLogin] = useState(false)
    useEffect(() => {
        invoke<boolean>("launched_at_login")
            .then((atLogin) => {
                if (!atLogin) return
                try {
                    if (sessionStorage.getItem(LOGIN_HANDLED_KEY)) return
                    sessionStorage.setItem(LOGIN_HANDLED_KEY, "1")
                } catch {
                    // Without storage a reload would handle it again, which is harmless
                }
                // The backend starts the window hidden; this covers a restored maximized state,
                // which Windows shows (and does nothing if the user already opened it)
                invoke("keep_hidden_after_login").catch(console.error)
                const current = getSettings()
                if (!current.queueEnabled || !current.startQueueAtLogin) return
                if (IS_LINUX) waitForDiscord().then(() => setStartQueueOnLogin(true))
                else setStartQueueOnLogin(true)
            })
            .catch(console.error)
    }, [])
    useEffect(() => {
        if (!startQueueOnLogin) return
        if (queueReady) {
            setStartQueueOnLogin(false)
            if (getActiveList().items.length === 0) {
                notify({ key: "queue.notifications.stoppedTitle" }, { key: "queue.notifications.loginEmptyList" }).catch(console.error)
                return
            }
            queueControls.start().catch(console.error)
        } else if (!isLoading && games.length === 0) {
            // The games list didn't load (no connection yet, no saved list): give up rather
            // than starting later, when the user refreshes the list for another reason
            setStartQueueOnLogin(false)
            notify({ key: "queue.notifications.stoppedTitle" }, { key: "queue.notifications.loginNoGames" }).catch(console.error)
        }
    }, [startQueueOnLogin, queueReady, queueControls, isLoading, games.length])

    // Tray menu: running games to stop, favorites to start and the queue, in the app language
    const favoriteIds = [...favorites].join(",")
    const runningIds = [...runningGames].join(",")
    const loadingIds = [...loadingGames].join(",")
    // Stop is always available; Start only once the queue can start (like the panel button)
    const queueTrayText = !settings.queueEnabled
        ? null
        : queue.run
            ? t("tray.queueStop")
            : queueReady && !queueControls.busy && activeQueueList.items.length > 0
                ? t("tray.queueStart", { name: activeQueueList.name || t("queue.defaultName") })
                : null
    useEffect(() => {
        const nameOf = (gameId: string) => gamesById.get(gameId)?.name || gameId
        const running = runningIds ? runningIds.split(",") : []
        const loading = new Set(loadingIds ? loadingIds.split(",") : [])
        invoke("update_tray_menu", {
            data: {
                show: t("tray.show"),
                quit: t("tray.quit"),
                running_title: t("tray.running", { total: running.length }),
                running: running.map((gameId) => ({
                    id: gameId,
                    text: t("tray.stop", { name: nameOf(gameId) }),
                    enabled: !loading.has(gameId),
                })),
                favorites_title: t("tray.favorites"),
                favorites: (favoriteIds ? favoriteIds.split(",") : [])
                    .filter((gameId) => gamesById.has(gameId))
                    .map((gameId) => ({
                        id: gameId,
                        text: nameOf(gameId),
                        enabled: !running.includes(gameId) && !loading.has(gameId),
                    }))
                    .sort((a, b) => a.text.localeCompare(b.text)),
                queue: queueTrayText,
            },
        }).catch(console.error)
    }, [gamesById, favoriteIds, runningIds, loadingIds, queueTrayText, t])

    const handleTrayAction = useStableCallback((action: TrayAction) => {
        if (action.action === "stop") {
            if (runningGames.has(action.game_id)) handleStopGame(action.game_id).catch(console.error)
        } else if (action.action === "start") {
            const game = gamesById.get(action.game_id)
            if (game && !runningGames.has(game.id) && !loadingGames.has(game.id)) {
                startGameDefault(game).catch(console.error)
            }
        } else if (action.action === "queue") {
            // Stop always works (it asks the backend which games run); Start needs the
            // queue to be ready, like the panel button
            if (getQueue().run) queueControls.stop().catch(console.error)
            else if (getSettings().queueEnabled && queueReady) queueControls.start().catch(console.error)
        }
    })
    useEffect(() => {
        const unlisten = listen<TrayAction>("tray-action", (event) => handleTrayAction(event.payload))
        return () => {
            unlisten.then((stop) => stop()).catch(console.error)
        }
    }, [])

    // Running games go on top whatever the search, first started first, so they are
    // always one glance away. They leave the favorites and the paged list meanwhile.
    const runningList = useMemo(
        () =>
            [...runningGames]
                .map((gameId) => gamesById.get(gameId))
                .filter((game): game is Game => game !== undefined)
                .sort((a, b) => (gameStartTimes.get(a.id) ?? 0) - (gameStartTimes.get(b.id) ?? 0)),
        [runningGames, gamesById, gameStartTimes]
    )

    // Separate favorites and non-favorites from filtered games
    const { favoriteGames, nonFavoriteGames } = useMemo(() => {
        const favs: Game[] = []
        const nonFavs: Game[] = []
        for (const game of filteredGames) {
            if (runningGames.has(game.id)) continue
            ;(favorites.has(game.id) ? favs : nonFavs).push(game)
        }
        return { favoriteGames: favs, nonFavoriteGames: nonFavs }
    }, [filteredGames, favorites, runningGames])

    // The page may end up past the last one when running games leave the list
    useEffect(() => {
        const lastPage = Math.max(1, Math.ceil(nonFavoriteGames.length / ITEMS_PER_PAGE))
        if (currentPage > lastPage) setCurrentPage(lastPage)
    }, [nonFavoriteGames.length, currentPage])

    const renderCard = (game: Game) => (
        <GameCard
            key={game.id}
            game={game}
            isRunning={runningGames.has(game.id)}
            isLoading={loadingGames.has(game.id)}
            isFavorite={favorites.has(game.id)}
            startTime={timerStartTimes.get(game.id)}
            questTimerEnabled={settings.questTimerEnabled}
            questTimerMinutes={settings.questTimerMinutes}
            onResetTimer={handleResetTimer}
            onStart={handleStartGame}
            onStop={handleStopGame}
            onToggleFavorite={handleToggleFavorite}
            queuePosition={queuePositions.get(game.id) ?? 0}
            onToggleQueue={settings.queueEnabled ? toggleQueued : undefined}
        />
    )

    // Pagination only applies to non-favorite games
    const totalPages = Math.ceil(nonFavoriteGames.length / ITEMS_PER_PAGE)
    const paginatedGames = useMemo(() => {
        const startIndex = (currentPage - 1) * ITEMS_PER_PAGE
        return nonFavoriteGames.slice(startIndex, startIndex + ITEMS_PER_PAGE)
    }, [nonFavoriteGames, currentPage])

    const goToPage = (page: number) => {
        const validPage = Math.max(1, Math.min(totalPages, page))
        setCurrentPage(validPage)
        // Scroll to top of the game list. The list scrolls inside the ScrollArea, not
        // the window (window.scrollTo did nothing)
        mainRef.current?.closest("[data-slot=scroll-area-viewport]")?.scrollTo({ top: 0, behavior: "smooth" })
    }

    const getPageNumbers = () => {
        const pages: (number | "ellipsis")[] = []
        if (totalPages <= 7) {
            for (let i = 1; i <= totalPages; i++) pages.push(i)
        } else {
            pages.push(1)
            if (currentPage > 3) pages.push("ellipsis")
            for (let i = Math.max(2, currentPage - 1); i <= Math.min(totalPages - 1, currentPage + 1); i++) {
                pages.push(i)
            }
            if (currentPage < totalPages - 2) pages.push("ellipsis")
            pages.push(totalPages)
        }
        return pages
    }

    // Create a map of running games info for the TitleBar task manager
    const runningGamesInfo = useMemo(() => {
        const map = new Map<string, { game: Game; isLoading: boolean; startTime: number }>()
        runningGames.forEach((gameId) => {
            // After a reload the list may have failed to load while the game still runs:
            // keep it listed by ID so it can still be stopped
            const game = gamesById.get(gameId) || { id: gameId, name: gameId, icon_hash: "" }
            map.set(gameId, {
                game,
                isLoading: loadingGames.has(gameId),
                startTime: timerStartTimes.get(gameId) || Date.now(),
            })
        })
        return map
    }, [runningGames, loadingGames, gamesById, timerStartTimes])

    return (
        <div className="app-shell h-screen flex flex-col bg-background/90 dark:bg-background/80 font-sans antialiased overflow-hidden">
            <TitleBar
                runningGames={runningGamesInfo}
                onStopGame={handleStopGame}
                onOpenSettings={() => {
                    setSettingsTab("general")
                    setSettingsOpen((open) => !open)
                }}
            />
            {settingsOpen && <SettingsPanel initialTab={settingsTab} onClose={closeSettings} />}

            <ScrollArea className="flex-1 mt-10">
                <main ref={mainRef} className="mx-5 pb-5 overflow-hidden max-sm:mx-2 max-sm:pb-3">
                    <div className="container mx-auto px-4 py-6 max-w-4xl overflow-hidden max-sm:px-2 max-sm:py-4">

                    {/* Search Bar */}
                    <div className="flex gap-2 mb-6 max-sm:gap-1.5 max-sm:flex-wrap">
                        <div className="relative flex-1">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                            <Input
                                type="text"
                                placeholder={t("search.placeholder")}
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="pl-10 bg-background max-sm:h-9 max-sm:text-xs"
                                disabled={isLoading}
                            />
                        </div>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    variant={steamOnlyFilter ? "default" : "outline"}
                                    size="icon"
                                    onClick={() => setSteamOnlyFilter((value) => !value)}
                                    disabled={isLoading}
                                    aria-pressed={steamOnlyFilter}
                                    aria-label={t("search.steamOnlyFilter")}
                                    className={`shrink-0 max-sm:h-9 max-sm:w-9 ${steamOnlyFilter ? "" : "bg-background"}`}
                                >
                                    <Filter className="h-4 w-4" />
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom">{t("search.steamOnlyFilter")}</TooltipContent>
                        </Tooltip>
                        <Button variant="outline" onClick={handleRefresh} disabled={isLoading || isRefreshing} className="bg-background whitespace-nowrap max-sm:h-9 max-sm:px-2 max-sm:text-xs">
                            {isRefreshing ? (
                                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                            ) : (
                                <RefreshCw className="h-4 w-4 mr-2" />
                            )}
                            {t("actions.refresh")}
                        </Button>
                    </div>

                    {/* Loading State */}
                    {isLoading ? (
                        <div className="flex flex-col items-center justify-center py-20">
                            <Loader2 className="h-12 w-12 animate-spin text-primary mb-4" />
                            <p className="text-muted-foreground">{t("loading.games")}</p>
                        </div>
                    ) : (
                        <>
                            {settings.queueEnabled && (
                                <QueuePanel
                                    gamesById={gamesById}
                                    controls={queueControls}
                                    ready={queueReady}
                                    onOpenSettings={() => openSettings("queue")}
                                />
                            )}

                            {/* Running Section */}
                            {runningList.length > 0 && (
                                <ListSection
                                    id="running"
                                    icon={<Play className="h-4 w-4 text-green-500 fill-green-500" />}
                                    title={t("running.title")}
                                    count={runningList.length}
                                    collapsed={settings.runningCollapsed}
                                    onToggle={() => setSettings({ runningCollapsed: !settings.runningCollapsed })}
                                >
                                    {runningList.map(renderCard)}
                                </ListSection>
                            )}

                            {/* Favorites Section */}
                            {favoriteGames.length > 0 && (
                                <ListSection
                                    id="favorites"
                                    icon={<Star className="h-4 w-4 text-yellow-500 fill-yellow-500" />}
                                    title={t("favorites.title")}
                                    count={favoriteGames.length}
                                    collapsed={settings.favoritesCollapsed}
                                    onToggle={() => setSettings({ favoritesCollapsed: !settings.favoritesCollapsed })}
                                >
                                    {favoriteGames.map(renderCard)}
                                </ListSection>
                            )}

                            {/* Game list */}
                            <div className="space-y-1">
                                {paginatedGames.length > 0 ? (
                                    paginatedGames.map(renderCard)
                                ) : filteredGames.length === 0 ? (
                                    <div className="text-center py-12 text-muted-foreground">
                                        <Gamepad2 className="h-12 w-12 mx-auto mb-4 opacity-50" />
                                        <p>{t("emptyState.noGamesFound")}</p>
                                    </div>
                                ) : null}
                            </div>

                            {totalPages > 1 && (
                                <div className="mt-6 space-y-4">
                                    <Pagination>
                                        <PaginationContent>
                                            <PaginationItem>
                                                <PaginationPrevious
                                                    href="#"
                                                    onClick={(e) => {
                                                        e.preventDefault()
                                                        goToPage(currentPage - 1)
                                                    }}
                                                    className={currentPage === 1 ? "pointer-events-none opacity-50" : "cursor-pointer"}
                                                />
                                            </PaginationItem>
                                            {getPageNumbers().map((page, index) =>
                                                page === "ellipsis" ? (
                                                    <PaginationItem key={`ellipsis-${index}`}>
                                                        <PaginationEllipsis />
                                                    </PaginationItem>
                                                ) : (
                                                    <PaginationItem key={page}>
                                                        <PaginationLink
                                                            href="#"
                                                            onClick={(e) => {
                                                                e.preventDefault()
                                                                goToPage(page)
                                                            }}
                                                            isActive={currentPage === page}
                                                            className="cursor-pointer"
                                                        >
                                                            {page}
                                                        </PaginationLink>
                                                    </PaginationItem>
                                                ),
                                            )}
                                            <PaginationItem>
                                                <PaginationNext
                                                    href="#"
                                                    onClick={(e) => {
                                                        e.preventDefault()
                                                        goToPage(currentPage + 1)
                                                    }}
                                                    className={currentPage === totalPages ? "pointer-events-none opacity-50" : "cursor-pointer"}
                                                />
                                            </PaginationItem>
                                        </PaginationContent>
                                    </Pagination>

                                    {/* Page Jump */}
                                    <div className="flex items-center justify-center gap-2 text-sm max-sm:flex-wrap max-sm:text-xs">
                                        <span className="text-muted-foreground">{t("pagination.goToPage")}</span>
                                        <Input
                                            type="number"
                                            min={1}
                                            max={totalPages}
                                            className="w-16 h-8 text-center max-sm:h-7 max-sm:w-14 max-sm:text-xs"
                                            onKeyDown={(e) => {
                                                if (e.key === "Enter") {
                                                    const value = parseInt((e.target as HTMLInputElement).value)
                                                    if (!isNaN(value)) {
                                                        goToPage(value)
                                                        ;(e.target as HTMLInputElement).value = ""
                                                    }
                                                }
                                            }}
                                        />
                                        <span className="text-muted-foreground">{t("pagination.of")} {totalPages}</span>
                                    </div>
                                </div>
                            )}

                            {/* Footer */}
                            <div className="mt-4 text-center text-sm text-muted-foreground wrap-break-word max-sm:text-xs">
                                {filteredGames.length > 0 ? (
                                    <>
                                        {runningList.length > 0 && (
                                            <span>{t("footer.running", { count: runningList.length })} • </span>
                                        )}
                                        {favoriteGames.length > 0 && (
                                            <span>{favoriteGames.length} {favoriteGames.length !== 1 ? t("footer.favorites") : t("footer.favorite")} • </span>
                                        )}
                                        {t("footer.showing")} {nonFavoriteGames.length > 0 ? ((currentPage - 1) * ITEMS_PER_PAGE) + 1 : 0}-{Math.min(currentPage * ITEMS_PER_PAGE, nonFavoriteGames.length)} {t("pagination.of")} {nonFavoriteGames.length} {nonFavoriteGames.length !== 1 ? t("footer.games") : t("footer.game")}
                                        {totalPages > 1 && ` (${t("footer.page")} ${currentPage} ${t("pagination.of")} ${totalPages})`}
                                    </>
                                ) : (
                                    <>{t("footer.noGames")}</>
                                )}

                                <p>
                                    Copyright © 2026 K1tsune12
                                </p>
                            </div>
                        </>
                    )}
                </div>
            </main>
            </ScrollArea>
            <Toaster />
        </div>
    )
}
