import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import {
    Check,
    ChevronDown,
    ChevronUp,
    ListOrdered,
    ListPlus,
    Loader2,
    Pencil,
    Play,
    Plus,
    Settings,
    SkipForward,
    Square,
    Trash2,
    X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { formatElapsedTime, getGameIconUrl, type Game } from "@/components/game-card"
import type { QueueControls } from "@/hooks/use-queue-runner"
import { toast } from "sonner"
import {
    clearList,
    createList,
    deleteList,
    getList,
    getQueue,
    moveQueued,
    nextQueueIndex,
    removeQueued,
    renameList,
    restoreList,
    selectList,
    useQueue,
    type QueueList,
} from "@/lib/queue"
import { useSettings } from "@/lib/settings"
import { cn } from "@/lib/utils"

const COLLAPSED_KEY = "disactivityQueueCollapsed"

function readCollapsed(): boolean {
    try {
        return localStorage.getItem(COLLAPSED_KEY) === "1"
    } catch {
        return false
    }
}

interface QueuePanelProps {
    gamesById: Map<string, Game>
    controls: QueueControls
    /** The queue can only start once the games and the running games are loaded */
    ready: boolean
    onOpenSettings: () => void
}

/** Saved game lists and the queue that plays them, shown above the games when the queue
 *  mode is on */
export function QueuePanel({ gamesById, controls, ready, onOpenSettings }: QueuePanelProps) {
    const { t } = useTranslation()
    const settings = useSettings()
    const { lists, activeListId, run } = useQueue()
    const activeList = lists.find((list) => list.id === activeListId) ?? lists[0]
    const runList = run ? getList(run.listId) : undefined
    const [collapsed, setCollapsed] = useState(readCollapsed)
    const [renaming, setRenaming] = useState(false)
    const [nameInput, setNameInput] = useState("")
    const [now, setNow] = useState(Date.now())
    const nameField = useRef<HTMLInputElement>(null)

    // Countdown of the current turn or break
    useEffect(() => {
        if (!run) return
        setNow(Date.now())
        const interval = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(interval)
    }, [run])

    useEffect(() => {
        if (renaming) nameField.current?.select()
    }, [renaming])

    const listName = (list: QueueList | undefined) => (list?.name ? list.name : t("queue.defaultName"))
    const gameName = (gameId: string) => gamesById.get(gameId)?.name ?? gameId

    const toggleCollapsed = () => {
        setCollapsed((value) => {
            try {
                localStorage.setItem(COLLAPSED_KEY, value ? "0" : "1")
            } catch {
                // Only a view preference
            }
            return !value
        })
    }

    const startRename = () => {
        setNameInput(activeList.name)
        setRenaming(true)
    }

    const finishRename = (save: boolean) => {
        if (save) renameList(activeList.id, nameInput)
        setRenaming(false)
    }

    const newList = () => {
        createList(t("queue.newListName", { number: lists.length + 1 }))
        setCollapsed(false)
    }

    /** Deleting or clearing a list can be undone from the message that confirms it. Only
     *  that list comes back; changes to other lists in the meantime are kept. */
    const withUndo = (change: () => string | void, message: string) => {
        const { lists: before, activeListId: activeBefore } = getQueue()
        const list = before.find((l) => l.id === activeList.id)
        if (!list) return
        const position = before.indexOf(list)
        const placeholderId = change() || undefined
        toast.success(message, {
            duration: 8000,
            action: {
                label: t("queue.undo"),
                onClick: () => restoreList(list, position, activeBefore, placeholderId),
            },
        })
    }

    const playingActive = run?.listId === activeList.id
    const statusText = (() => {
        if (!run) return null
        const items = runList?.items ?? []
        switch (run.phase) {
            case "starting":
                return t("queue.status.starting", { name: gameName(run.gameId) })
            case "playing": {
                const position = items.indexOf(run.gameId)
                return t("queue.status.playing", {
                    name: gameName(run.gameId),
                    position: position >= 0 ? position + 1 : "-",
                    total: items.length,
                    time: formatElapsedTime(run.phaseEndsAt - now),
                })
            }
            case "break": {
                const next = items[nextQueueIndex(run)]
                return t("queue.status.break", {
                    name: next ? gameName(next) : "-",
                    time: formatElapsedTime(run.phaseEndsAt - now),
                })
            }
        }
    })()
    const progress =
        run && run.phase !== "starting" && run.phaseEndsAt > run.phaseStartedAt
            ? Math.min(100, ((now - run.phaseStartedAt) / (run.phaseEndsAt - run.phaseStartedAt)) * 100)
            : 0

    return (
        <section className="mb-4 rounded-lg border border-primary/40 bg-primary/5 p-3 max-sm:p-2">
            <div className="flex flex-wrap items-center gap-2">
                <ListOrdered className="h-4 w-4 shrink-0 text-primary" />
                {renaming ? (
                    <form
                        className="flex min-w-0 flex-1 items-center gap-1"
                        onSubmit={(e) => {
                            e.preventDefault()
                            finishRename(true)
                        }}
                    >
                        <Input
                            ref={nameField}
                            value={nameInput}
                            maxLength={40}
                            placeholder={t("queue.defaultName")}
                            onChange={(e) => setNameInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                    e.stopPropagation()
                                    finishRename(false)
                                }
                            }}
                            className="h-8 bg-background"
                        />
                        <Button type="submit" size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={t("queue.save")} title={t("queue.save")}>
                            <Check className="h-4 w-4" />
                        </Button>
                        <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={t("queue.cancel")} title={t("queue.cancel")} onClick={() => finishRename(false)}>
                            <X className="h-4 w-4" />
                        </Button>
                    </form>
                ) : (
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="sm" className="h-8 min-w-0 max-w-full gap-1 px-2 font-semibold">
                                <span className="truncate">{listName(activeList)}</span>
                                <span className="shrink-0 text-xs font-normal text-muted-foreground">({activeList.items.length})</span>
                                <ChevronDown className="h-4 w-4 shrink-0" />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
                            {lists.map((list) => (
                                <DropdownMenuItem key={list.id} onClick={() => selectList(list.id)} className="cursor-pointer gap-2">
                                    <Check className={cn("h-4 w-4 shrink-0", list.id !== activeList.id && "invisible")} />
                                    <span className="flex-1 truncate">{listName(list)}</span>
                                    {run?.listId === list.id && <Play className="h-3.5 w-3.5 shrink-0 text-green-500" />}
                                    <span className="shrink-0 text-xs text-muted-foreground">{list.items.length}</span>
                                </DropdownMenuItem>
                            ))}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={newList} className="cursor-pointer gap-2">
                                <Plus className="h-4 w-4" />
                                {t("queue.newList")}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={startRename} className="cursor-pointer gap-2">
                                <Pencil className="h-4 w-4" />
                                {t("queue.rename")}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => withUndo(() => clearList(activeList.id), t("queue.cleared", { name: listName(activeList) }))}
                                disabled={activeList.items.length === 0 || playingActive}
                                className="cursor-pointer gap-2"
                            >
                                <X className="h-4 w-4" />
                                {t("queue.clear")}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => withUndo(() => deleteList(activeList.id), t("queue.deleted", { name: listName(activeList) }))}
                                disabled={playingActive}
                                className="cursor-pointer gap-2 text-destructive focus:text-destructive"
                            >
                                <Trash2 className="h-4 w-4" />
                                {t("queue.delete")}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}

                {!renaming && (
                    <div className="ml-auto flex shrink-0 items-center gap-1">
                        {run ? (
                            <>
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    className="h-8 gap-1.5 max-sm:px-2"
                                    disabled={run.phase === "starting" || controls.busy}
                                    onClick={() => void controls.skip()}
                                    title={t("queue.skip")}
                                >
                                    <SkipForward className="h-4 w-4" />
                                    <span className="max-[480px]:hidden">{t("queue.skip")}</span>
                                </Button>
                                <Button size="sm" variant="destructive" className="h-8 gap-1.5 max-sm:px-2" onClick={() => void controls.stop()} title={t("queue.stop")}>
                                    <Square className="h-4 w-4" />
                                    <span className="max-[480px]:hidden">{t("queue.stop")}</span>
                                </Button>
                            </>
                        ) : (
                            <Button
                                size="sm"
                                className="h-8 gap-1.5 max-sm:px-2"
                                disabled={!ready || controls.busy || activeList.items.length === 0}
                                onClick={() => void controls.start()}
                                title={t("queue.start")}
                            >
                                <Play className="h-4 w-4" />
                                <span className="max-[480px]:hidden">{t("queue.start")}</span>
                            </Button>
                        )}
                        <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8"
                            onClick={onOpenSettings}
                            aria-label={t("queue.settings")}
                            title={t("queue.settings")}
                        >
                            <Settings className="h-4 w-4" />
                        </Button>
                        <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8"
                            onClick={toggleCollapsed}
                            aria-expanded={!collapsed}
                            aria-label={collapsed ? t("queue.expand") : t("queue.collapse")}
                            title={collapsed ? t("queue.expand") : t("queue.collapse")}
                        >
                            {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
                        </Button>
                    </div>
                )}
            </div>

            {run && (
                <div className="mt-2 space-y-1">
                    <p className="flex items-center gap-1.5 text-xs text-foreground">
                        {run.phase === "starting" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        <span className="min-w-0 truncate">
                            {!playingActive && <span className="text-muted-foreground">{listName(runList)}: </span>}
                            {statusText}
                        </span>
                    </p>
                    <div className="h-1.5 overflow-hidden rounded-full bg-muted/50">
                        <div
                            className={cn("h-full rounded-full transition-all duration-1000 ease-linear", run.phase === "break" ? "bg-muted-foreground/60" : "bg-primary")}
                            style={{ width: `${progress}%` }}
                        />
                    </div>
                </div>
            )}

            {!collapsed && (
                <div className="mt-2">
                    <p className="mb-2 text-xs text-muted-foreground">
                        {settings.queueBreakMinutes === 0
                            ? t("queue.timingNoBreak", { minutes: settings.queueMinutes })
                            : t("queue.timing", { minutes: settings.queueMinutes, breakMinutes: settings.queueBreakMinutes })}
                    </p>
                    {activeList.items.length === 0 ? (
                        <p className="flex items-center gap-2 rounded-md border border-dashed border-border/60 p-3 text-xs text-muted-foreground">
                            <ListPlus className="h-4 w-4 shrink-0" />
                            {t("queue.empty")}
                        </p>
                    ) : (
                        <ol className="space-y-1">
                            {activeList.items.map((gameId, index) => {
                                const game = gamesById.get(gameId)
                                const current = playingActive && run?.gameId === gameId && run.phase !== "break"
                                // The queue goes on from the current game's place, so it can't move,
                                // and its neighbours can't swap with it
                                const lockedIndex = playingActive && run?.currentInList ? activeList.items.indexOf(run.gameId) : -1
                                const upLocked = lockedIndex >= 0 && (index === lockedIndex || index - 1 === lockedIndex)
                                const downLocked = lockedIndex >= 0 && (index === lockedIndex || index + 1 === lockedIndex)
                                return (
                                    <li
                                        key={gameId}
                                        className={cn(
                                            "flex items-center gap-2 rounded-md px-2 py-1",
                                            current ? "bg-green-500/15" : "bg-background/40"
                                        )}
                                    >
                                        <span className="w-5 shrink-0 text-right text-xs text-muted-foreground">{index + 1}</span>
                                        {game && (
                                            <img
                                                src={getGameIconUrl(game, 32)}
                                                alt=""
                                                className="h-6 w-6 shrink-0 rounded object-cover"
                                                onError={(e) => {
                                                    (e.target as HTMLImageElement).src = "/placeholder.svg"
                                                }}
                                            />
                                        )}
                                        <span className={cn("min-w-0 flex-1 truncate text-sm", !game && "text-muted-foreground")}>
                                            {game ? game.name : t("queue.missingGame", { id: gameId })}
                                        </span>
                                        {current && <Play className="h-3.5 w-3.5 shrink-0 text-green-500" />}
                                        <Button
                                            size="icon"
                                            variant="ghost"
                                            className="h-7 w-7 shrink-0"
                                            disabled={upLocked || index === 0}
                                            onClick={() => moveQueued(activeList.id, gameId, -1)}
                                            aria-label={t("queue.moveUp")}
                                            title={t("queue.moveUp")}
                                        >
                                            <ChevronUp className="h-4 w-4" />
                                        </Button>
                                        <Button
                                            size="icon"
                                            variant="ghost"
                                            className="h-7 w-7 shrink-0"
                                            disabled={downLocked || index === activeList.items.length - 1}
                                            onClick={() => moveQueued(activeList.id, gameId, 1)}
                                            aria-label={t("queue.moveDown")}
                                            title={t("queue.moveDown")}
                                        >
                                            <ChevronDown className="h-4 w-4" />
                                        </Button>
                                        <Button
                                            size="icon"
                                            variant="ghost"
                                            className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                                            onClick={() => removeQueued(activeList.id, gameId)}
                                            aria-label={t("queue.remove")}
                                            title={t("queue.remove")}
                                        >
                                            <X className="h-4 w-4" />
                                        </Button>
                                    </li>
                                )
                            })}
                        </ol>
                    )}
                </div>
            )}
        </section>
    )
}
