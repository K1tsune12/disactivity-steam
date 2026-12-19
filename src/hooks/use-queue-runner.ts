import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { Game } from "@/components/game-card"
import { getSettings } from "@/lib/settings"
import { getActiveList, getQueue, listItems, nextQueueIndex, setQueueRun, useQueue, type QueueRun } from "@/lib/queue"

interface QueueRunnerOptions {
    /** Queue mode is on. Turning it off stops a running queue. */
    enabled: boolean
    /** The games list loaded and the running games were read from the backend at least
     *  once. Until then (app start, page reload) the queue waits: it would otherwise take
     *  its running game for stopped, or skip games that are not loaded yet. */
    ready: boolean
    games: Game[]
    runningGames: Set<string>
    /** Games being started or stopped right now (their Run button shows a spinner) */
    loadingGames: Set<string>
    /** Start time (ms) of each running game, as shown by the progress bars */
    gameStartTimes: Map<string, number>
    /** Starts a game like a click on its Run button. Resolves to its start time, or null
     *  if it did not start. */
    startGame: (game: Game) => Promise<number | null>
    /** Resolves to false if the game could not be stopped */
    stopGame: (gameId: string) => Promise<boolean>
    /** Reads the running games from the backend now: game ID to start time */
    refreshRunning: () => Promise<Map<string, number>>
    /** The run reached the end of its list. `played` is how many games got a turn. */
    onFinished: (played: number) => void
    /** The run was stopped because its game could not be stopped at the end of its turn */
    onStopFailed: (gameId: string) => void
}

export interface QueueControls {
    /** Plays the active list from its first game */
    start: () => Promise<void>
    stop: () => Promise<void>
    /** Ends the current turn (or break) and goes to the next game now */
    skip: () => Promise<void>
    /** A step is in progress (a game starting or stopping): Start and Skip wait for it */
    busy: boolean
}

// A game that disappears from the running games this long after its turn began was
// stopped or closed outside the queue (Stop button, Task Manager), so its turn ends early.
// Covers the moment between a start and the running games list being updated.
const OUTSIDE_STOP_GRACE_MS = 5000
// After a page reload during a start, the start sent before the reload may still be
// finishing in the backend; wait this long before checking whether the game runs
const RESUME_START_WAIT_MS = 2500
// A game the queue could not stop at the end of its turn gets another try after this long,
// up to this many tries in all; then the queue stops and says why
const STOP_RETRY_MS = 10_000
const MAX_STOP_ATTEMPTS = 3

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Plays the games of a list one after another: each one for queueMinutes, with an
 *  optional break between them. Only games the queue started are stopped by it. */
export function useQueueRunner(options: QueueRunnerOptions): QueueControls {
    const latest = useRef(options)
    useLayoutEffect(() => {
        latest.current = options
    })
    const { run } = useQueue()
    // One step at a time (start, end of a turn, skip)
    const busy = useRef(false)
    const [busyState, setBusyState] = useState(false)
    // Bumped by stop(), so a step that was waiting for a game to start gives up
    const token = useRef(0)

    const controls = useMemo(() => {
        const isRunning = (gameId: string) => latest.current.runningGames.has(gameId)

        const exclusive = async (step: () => Promise<void>) => {
            if (busy.current) return
            busy.current = true
            setBusyState(true)
            try {
                await step()
            } catch (error) {
                console.error("Queue step failed:", error)
            } finally {
                busy.current = false
                setBusyState(false)
            }
        }

        /** Asks the backend; if that fails too, the game is taken as still running */
        const stillRunning = async (gameId: string) => {
            try {
                return (await latest.current.refreshRunning()).has(gameId)
            } catch {
                return true
            }
        }

        const finish = (played: number) => {
            setQueueRun(null)
            latest.current.onFinished(played)
        }

        /** Stops a game this run started, once it shows up as running: used when the queue
         *  was stopped while that game's start (sent before a page reload) was finishing */
        const stopWhenStarted = async (gameId: string) => {
            for (let attempt = 0; attempt < 4; attempt++) {
                if ((await latest.current.refreshRunning()).has(gameId)) {
                    await latest.current.stopGame(gameId)
                    return
                }
                await sleep(RESUME_START_WAIT_MS)
            }
        }

        /** Starts the first game of the list from `index` on that can run. Games missing
         *  from the games list or that fail to start are skipped. `resume` is a "starting"
         *  step left by a page reload. */
        const beginFrom = async (listId: string, index: number, played: number, myToken: number, resume?: QueueRun) => {
            for (let i = index; ; i++) {
                // Stopped while the previous game was being stopped or skipped
                if (token.current !== myToken) return
                let items = listItems(listId)
                if (i >= items.length) break
                const game = latest.current.games.find((g) => g.id === items[i])
                if (!game) continue
                const resumed = resume?.gameId === game.id ? resume : undefined
                let alreadyRunning = isRunning(game.id)
                let startedAt: number | null | undefined = alreadyRunning ? latest.current.gameStartTimes.get(game.id) : undefined
                if (latest.current.loadingGames.has(game.id)) {
                    // Being started (or stopped) by hand right now, which the backend would not
                    // let the queue do at the same time: wait for it, then see if it runs
                    for (let waited = 0; waited < 60_000 && latest.current.loadingGames.has(game.id); waited += 250) {
                        await sleep(250)
                        if (token.current !== myToken) return
                    }
                    try {
                        startedAt = (await latest.current.refreshRunning()).get(game.id)
                        alreadyRunning = startedAt !== undefined
                    } catch {
                        alreadyRunning = isRunning(game.id)
                        startedAt = alreadyRunning ? latest.current.gameStartTimes.get(game.id) : undefined
                    }
                    if (token.current !== myToken) return
                }
                if (resumed && !alreadyRunning) {
                    await sleep(RESUME_START_WAIT_MS)
                    if (token.current !== myToken) {
                        if (resumed.startedByQueue) await stopWhenStarted(game.id)
                        return
                    }
                    startedAt = (await latest.current.refreshRunning()).get(game.id)
                    alreadyRunning = startedAt !== undefined
                    if (token.current !== myToken) {
                        if (resumed.startedByQueue) await stopWhenStarted(game.id)
                        return
                    }
                    // The list may have changed during the wait
                    items = listItems(listId)
                    const position = items.indexOf(game.id)
                    if (position < 0) {
                        // Removed meanwhile: it no longer gets a turn
                        if (alreadyRunning && resumed.startedByQueue) await latest.current.stopGame(game.id)
                        i--
                        continue
                    }
                    i = position
                }
                // Started before a reload by this run: still the queue's own game
                const startedByQueue = resumed?.startedByQueue || !alreadyRunning
                setQueueRun({
                    listId,
                    phase: "starting",
                    index: i,
                    gameId: game.id,
                    currentInList: true,
                    startedByQueue,
                    played,
                    phaseStartedAt: Date.now(),
                    phaseEndsAt: 0,
                })
                if (!alreadyRunning) startedAt = await latest.current.startGame(game)
                if (token.current !== myToken) {
                    // The queue was stopped while this game was starting
                    if (startedAt != null && startedByQueue) await latest.current.stopGame(game.id)
                    return
                }
                if (startedAt === null) {
                    // Failed: go on after it, from where it is now (the list may have been
                    // edited during the start; editList keeps the run's position right)
                    const current = getQueue().run
                    i = (current ? nextQueueIndex(current) : i + 1) - 1
                    continue
                }
                const turnStart = startedAt ?? Date.now()
                // The list may have been edited while the game was starting: editList kept
                // the run's position right (the game, or the next one once it was removed)
                const tracked = getQueue().run
                const position = listItems(listId).indexOf(game.id)
                const followed = position < 0 && tracked?.gameId === game.id && !tracked.currentInList
                // The turn counts from the game's real start, like its progress bar
                setQueueRun({
                    listId,
                    phase: "playing",
                    index: position >= 0 ? position : followed ? tracked.index : i,
                    gameId: game.id,
                    currentInList: position >= 0,
                    nextGameId: position >= 0 ? undefined : followed ? tracked.nextGameId : listItems(listId)[i],
                    startedByQueue,
                    played: played + 1,
                    phaseStartedAt: turnStart,
                    phaseEndsAt: turnStart + getSettings().queueMinutes * 60_000,
                })
                return
            }
            if (token.current === myToken) finish(played)
        }

        /** Ends the current game's turn: stops it if the queue started it, then goes to the
         *  break or straight to the next game */
        const endTurn = async (current: QueueRun, myToken: number, skipBreak: boolean) => {
            if (current.startedByQueue && isRunning(current.gameId)) {
                const stopped = await latest.current.stopGame(current.gameId)
                if (!stopped && (await stillRunning(current.gameId))) {
                    // Could not stop it: keep its turn and try again shortly, rather than
                    // going on and leaving it running with nothing to stop it
                    if (token.current !== myToken) return
                    const attempts = (current.stopAttempts ?? 0) + 1
                    if (attempts >= MAX_STOP_ATTEMPTS) {
                        setQueueRun(null)
                        latest.current.onStopFailed(current.gameId)
                        return
                    }
                    const now = getQueue().run ?? current
                    // A Skip that failed this way still skips the break on the next try
                    setQueueRun({
                        ...now,
                        stopAttempts: attempts,
                        skipBreak: skipBreak || now.skipBreak,
                        phaseEndsAt: Date.now() + STOP_RETRY_MS,
                    })
                    return
                }
            }
            if (token.current !== myToken) return
            // Read again: the list may have changed while the game was stopping
            const now = getQueue().run ?? current
            const next = nextQueueIndex(now)
            if (next >= listItems(now.listId).length) return finish(now.played)
            const breakMs = getSettings().queueBreakMinutes * 60_000
            if (breakMs > 0 && !skipBreak) {
                const at = Date.now()
                setQueueRun({
                    ...now,
                    phase: "break",
                    stopAttempts: undefined,
                    skipBreak: undefined,
                    phaseStartedAt: at,
                    phaseEndsAt: at + breakMs,
                })
                return
            }
            await beginFrom(now.listId, next, now.played, myToken)
        }

        /** Whether the run has a step to take now (checked first: a step re-renders the page) */
        const isDue = (current: QueueRun, now: number) => {
            if (current.phase === "playing") {
                const endedOutside =
                    !isRunning(current.gameId) && now - current.phaseStartedAt > OUTSIDE_STOP_GRACE_MS
                return now >= current.phaseEndsAt || endedOutside
            }
            return current.phase === "break" ? now >= current.phaseEndsAt : true
        }

        const tick = () => {
            const waiting = getQueue().run
            if (waiting && !isDue(waiting, Date.now())) return Promise.resolve()
            return exclusive(async () => {
                const current = getQueue().run
                if (!current) return
                const now = Date.now()
                const myToken = token.current
                if (current.phase === "playing") {
                    const endedOutside =
                        !isRunning(current.gameId) && now - current.phaseStartedAt > OUTSIDE_STOP_GRACE_MS
                    if (now >= current.phaseEndsAt || endedOutside) await endTurn(current, myToken, current.skipBreak ?? false)
                } else if (current.phase === "break") {
                    if (now >= current.phaseEndsAt) {
                        await beginFrom(current.listId, nextQueueIndex(current), current.played, myToken)
                    }
                } else {
                    // "starting" left behind by a page reload during a start
                    await beginFrom(current.listId, current.index, current.played, myToken, current)
                }
            })
        }

        const start = () =>
            exclusive(async () => {
                const list = getActiveList()
                if (!latest.current.ready || getQueue().run || list.items.length === 0) return
                token.current++
                await beginFrom(list.id, 0, 0, token.current)
            })

        const stop = async () => {
            token.current++
            const current = getQueue().run
            setQueueRun(null)
            // A step in progress stops its own game once it sees the new token (a second
            // stop of the same game at the same time would be refused by the backend)
            if (busy.current || !current || current.phase === "break" || !current.startedByQueue) return
            // Busy until the game is stopped: Start stays disabled meanwhile (panel button and
            // tray item), rather than taking the game that is still closing for one that was
            // already running
            await exclusive(async () => {
                if (current.phase === "starting") {
                    // Left by a page reload during a start, which the backend may still be finishing
                    await stopWhenStarted(current.gameId)
                    return
                }
                // Asks the backend: right after a page reload the running games are not known yet
                let running: boolean
                try {
                    running = (await latest.current.refreshRunning()).has(current.gameId)
                } catch {
                    running = isRunning(current.gameId)
                }
                if (running) await latest.current.stopGame(current.gameId)
            })
        }

        const skip = () =>
            exclusive(async () => {
                const current = getQueue().run
                if (!current) return
                if (current.phase === "playing" && current.stopAttempts) {
                    // Its game couldn't be stopped and the retry is pending: count only those
                    // spaced tries, and let the retry skip the break
                    setQueueRun({ ...current, skipBreak: true })
                } else if (current.phase === "playing") await endTurn(current, token.current, true)
                else if (current.phase === "break") {
                    await beginFrom(current.listId, nextQueueIndex(current), current.played, token.current)
                }
            })

        return { tick, start, stop, skip }
    }, [])

    const hasRun = run !== null
    useEffect(() => {
        if (!hasRun || !options.enabled || !options.ready) return
        const interval = setInterval(() => void controls.tick(), 1000)
        return () => clearInterval(interval)
    }, [hasRun, options.enabled, options.ready, controls])

    // Queue mode turned off: stop the queue, like the Stop button. Waits for `ready`, or a
    // game started by the queue would not be known as running yet and would stay open.
    useEffect(() => {
        if (!options.enabled && options.ready && getQueue().run) void controls.stop()
    }, [options.enabled, options.ready, controls])

    return useMemo(
        () => ({ start: controls.start, stop: controls.stop, skip: controls.skip, busy: busyState }),
        [controls, busyState]
    )
}
