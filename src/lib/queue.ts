import { useSyncExternalStore } from "react"

/** A saved list of games, played in order by the queue */
export interface QueueList {
    id: string
    name: string
    /** Game IDs in play order */
    items: string[]
}

/** The queue run in progress (see hooks/use-queue-runner.ts) */
export interface QueueRun {
    /** List being played. Editing it is fine; other lists can be edited and selected. */
    listId: string
    /** "starting": `gameId` (at `index`) is being started. "playing": `gameId` has its
     *  turn until `phaseEndsAt`. "break": the pause after `gameId` until `phaseEndsAt`. */
    phase: "starting" | "playing" | "break"
    /** Position of the current game in the list, kept up to date when the list is edited
     *  (see editList). Once the current game is removed from the list, the position of
     *  the game that comes next instead (`nextGameId`). */
    index: number
    /** Current game */
    gameId: string
    /** False once the current game was removed from the list: `index` then points to
     *  the next game */
    currentInList: boolean
    /** Next game, tracked while `currentInList` is false */
    nextGameId?: string
    /** Only games started by the queue are stopped by it: one that was already running
     *  keeps running when its turn ends */
    startedByQueue: boolean
    /** Games that got a turn in this run (a run where none could start ends with a
     *  warning instead of the end action) */
    played: number
    phaseStartedAt: number
    phaseEndsAt: number
    /** Failed tries to stop the game at the end of its turn (see endTurn) */
    stopAttempts?: number
    /** The turn was ended by Skip, which goes on without the break, also when retried */
    skipBreak?: boolean
}

export interface QueueState {
    lists: QueueList[]
    /** List shown in the queue panel and edited by the buttons on the game cards */
    activeListId: string
    run: QueueRun | null
}

// The lists are kept between launches. The run is kept only for the session: it survives
// a page reload, like the running games, but not closing the app (which stops them).
const LISTS_KEY = "disactivityQueueLists"
const RUN_KEY = "disactivityQueueRun"

function newId(): string {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function readLists(): Pick<QueueState, "lists" | "activeListId"> | null {
    try {
        const saved = JSON.parse(localStorage.getItem(LISTS_KEY) || "null")
        if (!saved || !Array.isArray(saved.lists)) return null
        const lists: QueueList[] = saved.lists
            .filter((list: QueueList) => list && typeof list.id === "string" && Array.isArray(list.items))
            .map((list: QueueList) => ({
                id: list.id,
                name: String(list.name ?? ""),
                items: list.items.filter((id) => typeof id === "string"),
            }))
        if (lists.length === 0) return null
        const activeListId = lists.some((list) => list.id === saved.activeListId) ? saved.activeListId : lists[0].id
        return { lists, activeListId }
    } catch {
        return null
    }
}

function readRun(): QueueRun | null {
    try {
        const run = JSON.parse(sessionStorage.getItem(RUN_KEY) || "null")
        return run && typeof run.phase === "string" && typeof run.listId === "string" && typeof run.played === "number"
            ? run
            : null
    } catch {
        return null
    }
}

/** A list with an empty name shows a default name in the UI language */
function emptyList(): QueueList {
    return { id: newId(), name: "", items: [] }
}

function initialState(): QueueState {
    const saved = readLists()
    const run = readRun()
    if (saved) {
        return { ...saved, run: run && saved.lists.some((list) => list.id === run.listId) ? run : null }
    }
    const first = emptyList()
    return { lists: [first], activeListId: first.id, run: null }
}

let state: QueueState = initialState()
const listeners = new Set<() => void>()

function update(next: Partial<QueueState>) {
    state = { ...state, ...next }
    try {
        if (next.lists || next.activeListId) {
            localStorage.setItem(LISTS_KEY, JSON.stringify({ lists: state.lists, activeListId: state.activeListId }))
        }
    } catch {
        // Keep the lists for this session even if they cannot be saved
    }
    try {
        if ("run" in next) {
            if (state.run) sessionStorage.setItem(RUN_KEY, JSON.stringify(state.run))
            else sessionStorage.removeItem(RUN_KEY)
        }
    } catch {
        // Only matters after a page reload
    }
    listeners.forEach((listener) => listener())
}

export function getQueue(): QueueState {
    return state
}

// One subscribe function for every component: a new one per render makes React
// unsubscribe and subscribe again each time
function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

export function useQueue(): QueueState {
    return useSyncExternalStore(
        subscribe,
        () => state
    )
}

export function getList(listId: string): QueueList | undefined {
    return state.lists.find((list) => list.id === listId)
}

export function getActiveList(): QueueList {
    return getList(state.activeListId) ?? state.lists[0]
}

/** Keeps the run's position right after its list changed: it follows the current game
 *  while it is in the list, then the game that came after it */
function followEdit(run: QueueRun, items: string[]): QueueRun {
    if (run.currentInList) {
        const position = items.indexOf(run.gameId)
        if (position >= 0) return { ...run, index: position }
        // Removed: the game now at its place is the next one
        const index = Math.min(run.index, items.length)
        return { ...run, currentInList: false, index, nextGameId: items[index] }
    }
    const position = run.nextGameId ? items.indexOf(run.nextGameId) : -1
    if (position >= 0) return { ...run, index: position }
    const index = Math.min(run.index, items.length)
    return { ...run, index, nextGameId: items[index] }
}

function editList(listId: string, change: (items: string[]) => string[]) {
    const lists = state.lists.map((list) => (list.id === listId ? { ...list, items: change(list.items) } : list))
    const run = state.run
    if (run?.listId === listId) {
        const items = lists.find((list) => list.id === listId)?.items ?? []
        update({ lists, run: followEdit(run, items) })
    } else {
        update({ lists })
    }
}

/** Adds the game to the active list, or removes it if it is there */
export function toggleQueued(gameId: string) {
    editList(getActiveList().id, (items) =>
        items.includes(gameId) ? items.filter((id) => id !== gameId) : [...items, gameId]
    )
}

/** Swaps a game with its neighbour. The game being played can't move (the queue goes on
 *  from its place), so swaps that involve it are refused. Once it was removed from the
 *  list, the queue goes on from its old place: whatever game is moved there plays next. */
export function moveQueued(listId: string, gameId: string, delta: number) {
    const run = state.run
    const nextPlace = run?.listId === listId && !run.currentInList ? run.index : undefined
    editList(listId, (items) => {
        const from = items.indexOf(gameId)
        const to = from + delta
        if (from < 0 || to < 0 || to >= items.length) return items
        const run = state.run
        if (run?.listId === listId && run.currentInList && (items[from] === run.gameId || items[to] === run.gameId)) {
            return items
        }
        const next = [...items]
        ;[next[from], next[to]] = [next[to], next[from]]
        return next
    })
    if (nextPlace !== undefined && state.run) {
        update({ run: { ...state.run, index: nextPlace, nextGameId: listItems(listId)[nextPlace] } })
    }
}

export function removeQueued(listId: string, gameId: string) {
    editList(listId, (items) => items.filter((id) => id !== gameId))
}

export function clearList(listId: string) {
    editList(listId, () => [])
}

/** Creates an empty list and makes it the active one */
export function createList(name: string): string {
    const list: QueueList = { ...emptyList(), name: name.trim() }
    update({ lists: [...state.lists, list], activeListId: list.id })
    return list.id
}

/** An empty name goes back to the default name */
export function renameList(listId: string, name: string) {
    update({ lists: state.lists.map((list) => (list.id === listId ? { ...list, name: name.trim() } : list)) })
}

/** Deletes a list. The list being played can't be deleted, and there is always one list:
 *  deleting the last one creates an empty one, whose ID is returned (see restoreList). */
export function deleteList(listId: string): string | undefined {
    if (state.run?.listId === listId) return undefined
    const lists = state.lists.filter((list) => list.id !== listId)
    const placeholder = lists.length === 0 ? emptyList() : undefined
    if (placeholder) lists.push(placeholder)
    const activeListId = lists.some((list) => list.id === state.activeListId) ? state.activeListId : lists[0].id
    update({ lists, activeListId })
    return placeholder?.id
}

/** "Undo" for a delete or clear: puts that one list back as it was, at its old place,
 *  leaving the other lists as they are now. `placeholderId` is the empty list created by
 *  deleting the last list, removed again. */
export function restoreList(list: QueueList, position: number, activeListId: string, placeholderId?: string) {
    let lists = state.lists.filter((l) => l.id !== placeholderId || l.items.length > 0)
    if (lists.some((l) => l.id === list.id)) {
        // Cleared: the list being played keeps its current games
        lists = lists.map((l) => (l.id === list.id && state.run?.listId !== l.id ? list : l))
    } else {
        lists = [...lists.slice(0, position), list, ...lists.slice(position)]
    }
    update({ lists, activeListId: lists.some((l) => l.id === activeListId) ? activeListId : lists[0].id })
}

export function selectList(listId: string) {
    if (getList(listId)) update({ activeListId: listId })
}

export function setQueueRun(run: QueueRun | null) {
    update({ run })
}

/** Games of a list (empty if it was deleted) */
export function listItems(listId: string): string[] {
    return getList(listId)?.items ?? []
}

/** Position of the game that comes after the run's current one */
export function nextQueueIndex(run: QueueRun): number {
    return run.currentInList ? run.index + 1 : run.index
}
