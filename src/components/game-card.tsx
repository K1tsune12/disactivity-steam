"use client"

import { useState, useEffect, memo } from "react"
import { useTranslation } from "react-i18next"
import { Button, buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { Info, Play, Square, Loader2, Star, ChevronDown, Gamepad2, ListPlus, RotateCcw, SquareTerminal } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useIconHash } from "@/lib/app-icons"
import { defaultGameArguments, resetGameArguments, setGameArguments, useGameArguments } from "@/lib/game-arguments"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

export interface Executable {
    name: string
    os?: string
    is_launcher?: boolean
    /** Command line Discord also checks for this executable */
    arguments?: string | null
}

export interface ThirdPartySku {
    distributor: string
    id?: string | null
}

export interface Game {
    id: string
    name: string
    icon_hash: string
    executables?: Executable[] | null
    aliases?: string[] | null
    third_party_skus?: ThirdPartySku[] | null
}

export function getSteamAppIds(game: Game): string[] {
    return (game.third_party_skus || [])
        .filter((sku) => sku.distributor === "steam" && sku.id)
        .map((sku) => sku.id as string)
}

function getWin32Executables(game: Game): Executable[] {
    return (game.executables || []).filter(
        (exe) => exe.os === "win32" && !exe.name.startsWith(">")
    )
}

/** Without registered executables the only way to run is Steam library mode */
export function isSteamOnly(game: Game): boolean {
    return getWin32Executables(game).length === 0 && getSteamAppIds(game).length > 0
}

interface GameCardProps {
    game: Game
    isRunning: boolean
    isLoading: boolean
    isFavorite: boolean
    startTime?: number
    /** Quest timer settings, given by the list so a settings change elsewhere leaves the cards alone */
    questTimerEnabled: boolean
    questTimerMinutes: number
    onStart: (game: Game, selectedExecutable?: string, useSteam?: boolean) => void
    onStop: (gameId: string) => void
    onToggleFavorite: (gameId: string) => void
    /** Position in the active queue list (1-based), 0 if not in it */
    queuePosition?: number
    /** Only given in queue mode; without it the queue button is not shown */
    onToggleQueue?: (gameId: string) => void
    /** Starts the game's time over from zero while it keeps running */
    onResetTimer?: (gameId: string) => void
}

const FALLBACK_ICON = "https://cdn.discordapp.com/embed/avatars/0.png"

function getGameIconUrl(game: Game, size: number, iconHash: string | null): string {
    if (iconHash) {
        return `https://cdn.discordapp.com/app-icons/${game.id}/${iconHash}.png?size=${size}&keep_aspect_ratio=false`
    }
    return FALLBACK_ICON
}

/** The game's icon, fetched from Discord when the games list has none */
export function GameIcon({ game, size, className, alt = "" }: { game: Game; size: number; className?: string; alt?: string }) {
    const iconHash = useIconHash(game.id, game.icon_hash)
    return (
        <img
            src={getGameIconUrl(game, size, iconHash)}
            alt={alt}
            className={className}
            onError={(e) => {
                // Offline the fallback fails too: setting it again would retry forever
                if (e.currentTarget.src !== FALLBACK_ICON) e.currentTarget.src = FALLBACK_ICON
            }}
        />
    )
}

/** Edit the command line the game starts with; it starts filled with what is in use now */
function ArgumentsDialog({ game, saved, onClose }: { game: Game; saved: string | undefined; onClose: () => void }) {
    const { t } = useTranslation()
    const discordDefault = defaultGameArguments(game)
    const [value, setValue] = useState(saved ?? discordDefault)

    const save = () => {
        // The same as Discord's is not stored, so a later change in Discord's list applies
        if (value.trim() === discordDefault.trim()) resetGameArguments(game.id)
        else setGameArguments(game.id, value)
        onClose()
    }

    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent>
                <DialogTitle>{t("gameCard.argumentsTitle", { name: game.name })}</DialogTitle>
                <DialogDescription>{t("gameCard.argumentsDescription")}</DialogDescription>
                <form
                    className="grid gap-3"
                    onSubmit={(e) => {
                        e.preventDefault()
                        save()
                    }}
                >
                    <Input
                        autoFocus
                        value={value}
                        onChange={(e) => setValue(e.target.value)}
                        placeholder={t("gameCard.argumentsPlaceholder")}
                        aria-label={t("gameCard.arguments")}
                        className="font-mono"
                        spellCheck={false}
                    />
                    <p className="text-xs text-muted-foreground">
                        {discordDefault
                            ? t("gameCard.argumentsDefault", { value: discordDefault })
                            : t("gameCard.argumentsNoDefault")}
                    </p>
                    <div className="flex flex-wrap justify-end gap-2">
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="mr-auto"
                            onClick={() => setValue(discordDefault)}
                            disabled={value === discordDefault}
                        >
                            {t("gameCard.argumentsRestore")}
                        </Button>
                        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                            {t("gameCard.argumentsCancel")}
                        </Button>
                        <Button type="submit" size="sm">
                            {t("gameCard.argumentsSave")}
                        </Button>
                    </div>
                </form>
            </DialogContent>
        </Dialog>
    )
}

export function formatElapsedTime(ms: number): string {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000))
    const hours = Math.floor(totalSeconds / 3600)
    const minutes = Math.floor((totalSeconds % 3600) / 60)
    const seconds = totalSeconds % 60
    const pad = (n: number) => n.toString().padStart(2, "0")
    if (hours > 0) return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    return `${pad(minutes)}:${pad(seconds)}`
}

// Memoized: the app re-renders on every key typed in the search and every game start or
// stop, and only the cards whose own props changed need to follow
export const GameCard = memo(function GameCard({ game, isRunning, isLoading, isFavorite, startTime, questTimerEnabled, questTimerMinutes, onStart, onStop, onToggleFavorite, queuePosition = 0, onToggleQueue, onResetTimer }: GameCardProps) {
    const { t } = useTranslation()
    const [elapsed, setElapsed] = useState(0)
    const customArguments = useGameArguments(game.id)
    const [argumentsOpen, setArgumentsOpen] = useState(false)

    useEffect(() => {
        if (!isRunning || !startTime) {
            setElapsed(0)
            return
        }
        setElapsed(Date.now() - startTime)
        const interval = setInterval(() => {
            setElapsed(Date.now() - startTime)
        }, 1000)
        return () => clearInterval(interval)
    }, [isRunning, startTime])

    const questTimerMs = questTimerMinutes * 60 * 1000
    const progress = Math.min((elapsed / questTimerMs) * 100, 100)

    const win32Executables = getWin32Executables(game)
    const hasSteam = getSteamAppIds(game).length > 0
    const steamOnly = isSteamOnly(game)
    // The menu also holds the game's arguments, so every game with an executable has it
    const hasRunOptions = win32Executables.length > 0

    const handleClick = () => {
        if (isRunning) {
            onStop(game.id)
        } else {
            onStart(game, undefined, steamOnly)
        }
    }

    return (
        // content-visibility skips layout and paint of cards outside the scroll view.
        // Plain cards use .game-card-glass (App.css) instead of a backdrop blur, which cost a
        // GPU pass per card on every scroll frame for the same look.
        <div className={`flex items-center gap-4 p-3 rounded-lg border transition-colors overflow-hidden [content-visibility:auto] [contain-intrinsic-size:auto_80px] max-sm:gap-2 max-sm:p-2 ${
            isRunning 
                ? "border-green-500/50 bg-green-500/10 hover:bg-green-500/15" 
                : isFavorite
                    ? "border-yellow-500/50 bg-yellow-500/17 hover:bg-yellow-500/25"
                    : "border-border/50 game-card-glass"
        }`}>
            <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-md bg-muted/50 max-sm:h-11 max-sm:w-11">
                <GameIcon game={game} size={128} alt={game.name} className="object-cover w-full h-full" />
                {isRunning && (
                    <div className="absolute inset-0 flex items-center justify-center bg-green-500/20">
                        <div className="w-3 h-3 bg-green-500 rounded-full animate-pulse" />
                    </div>
                )}
            </div>

            <div className="flex-1 min-w-0 overflow-hidden">
                <div className="flex items-center gap-2 min-w-0">
                    <h3 className="font-medium text-foreground truncate min-w-0 max-sm:text-sm">{game.name}</h3>
                    {steamOnly && (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <span className="text-xs px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-500 font-medium whitespace-nowrap shrink-0 cursor-help max-sm:text-[10px] max-sm:px-1">
                                    Steam
                                </span>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="max-w-xs">
                                {t("gameCard.steamOnly")}
                            </TooltipContent>
                        </Tooltip>
                    )}
                    {isRunning && (
                        <span className="text-xs px-1.5 py-0.5 rounded bg-green-500/20 text-green-500 font-medium whitespace-nowrap shrink-0 max-sm:text-[10px] max-sm:px-1">
                            {formatElapsedTime(elapsed)}
                        </span>
                    )}
                    {isRunning && onResetTimer && (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <button
                                    type="button"
                                    onClick={() => onResetTimer(game.id)}
                                    disabled={isLoading}
                                    aria-label={t("gameCard.resetTimer")}
                                    className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground hover:bg-muted/60 disabled:opacity-50"
                                >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                            </TooltipTrigger>
                            <TooltipContent side="top" className="max-w-xs">
                                {t("gameCard.resetTimerHint")}
                            </TooltipContent>
                        </Tooltip>
                    )}
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <Info className="h-4 w-4 text-muted-foreground hover:text-foreground cursor-help shrink-0" />
                        </TooltipTrigger>
                        <TooltipContent side="top" className="max-w-xs">
                            <div className="space-y-1">
                                <p className="font-semibold">{game.name}</p>
                                <p className="text-xs text-muted-foreground">{t("gameCard.id")}: {game.id}</p>
                                {game.executables && game.executables.length > 0 && (
                                    <div className="text-xs">
                                        <p className="font-medium">{t("gameCard.executables")}:</p>
                                        <ul className="list-disc list-inside max-h-32 overflow-y-auto">
                                            {game.executables.map((exe, idx) => (
                                                <li key={idx} className="text-muted-foreground truncate">
                                                    {exe.name} {exe.os && <span className="opacity-70">({exe.os})</span>}
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                            </div>
                        </TooltipContent>
                    </Tooltip>
                </div>
                <span className="block truncate max-w-full text-xs text-muted-foreground font-mono max-sm:text-[10px]">{t("gameCard.id")}: {game.id}</span>
                {isRunning && questTimerEnabled && (
                    <div className="mt-1.5 flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-muted/50 overflow-hidden">
                            <div
                                className={`h-full rounded-full transition-all duration-1000 ease-linear ${
                                    progress >= 100 ? "bg-green-500" : "bg-primary"
                                }`}
                                style={{ width: `${progress}%` }}
                            />
                        </div>
                        <span className="text-[10px] text-muted-foreground whitespace-nowrap shrink-0 max-sm:hidden">
                            {formatElapsedTime(elapsed)} / {formatElapsedTime(questTimerMs)}
                        </span>
                    </div>
                )}
            </div>

            {onToggleQueue && (
                <Tooltip>
                    <TooltipTrigger asChild>
                        <Button
                            size="icon"
                            variant="ghost"
                            className="shrink-0 h-8 w-8 max-sm:h-7 max-sm:w-7"
                            onClick={() => onToggleQueue(game.id)}
                            aria-pressed={queuePosition > 0}
                            aria-label={queuePosition > 0 ? t("queue.removeFromList", { position: queuePosition }) : t("queue.addToList")}
                        >
                            {queuePosition > 0 ? (
                                <span className="min-w-5 rounded bg-primary px-1 text-xs font-semibold text-primary-foreground">
                                    {queuePosition}
                                </span>
                            ) : (
                                <ListPlus className="h-4 w-4 text-muted-foreground" />
                            )}
                        </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top">
                        {queuePosition > 0 ? t("queue.removeFromList", { position: queuePosition }) : t("queue.addToList")}
                    </TooltipContent>
                </Tooltip>
            )}

            <Tooltip>
                <TooltipTrigger asChild>
                    <Button
                        size="icon"
                        variant="ghost"
                        className="shrink-0 h-8 w-8 max-sm:h-7 max-sm:w-7"
                        onClick={() => onToggleFavorite(game.id)}
                    >
                        <Star
                            className={`h-4 w-4 transition-colors ${
                                isFavorite 
                                    ? "fill-yellow-500 text-yellow-500" 
                                    : "text-muted-foreground hover:text-yellow-500"
                            }`}
                        />
                    </Button>
                </TooltipTrigger>
                <TooltipContent side="top">
                    {isFavorite ? t("favorites.remove") : t("favorites.add")}
                </TooltipContent>
            </Tooltip>

            <div className="grid shrink-0">
                {/* Invisible copy of the Start button with its options menu, in the same grid
                    cell: every card's button takes its width, with or without the menu, so
                    the buttons and stars line up */}
                <div aria-hidden="true" className="invisible flex [grid-area:1/1]">
                    <span className={cn(buttonVariants({ size: "sm" }), "rounded-r-none max-sm:h-8 max-sm:px-2")}>
                        <Play className="h-4 w-4 mr-1.5" />
                        <span className="max-[420px]:hidden">{t("actions.run")}</span>
                    </span>
                    <span className={cn(buttonVariants({ size: "sm" }), "rounded-l-none border-l px-1.5 max-sm:h-8")}>
                        <ChevronDown className="h-4 w-4" />
                    </span>
                </div>
                <div className="flex [grid-area:1/1]">
                    <Button
                        size="sm"
                        onClick={handleClick}
                        className={`flex-1 max-sm:h-8 max-sm:px-2 ${!isRunning && hasRunOptions ? "rounded-r-none" : ""}`}
                        variant={isRunning ? "destructive" : "default"}
                        disabled={isLoading}
                    >
                        {isLoading ? (
                            <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                        ) : isRunning ? (
                            <Square className="h-4 w-4 mr-1.5" />
                        ) : (
                            <Play className="h-4 w-4 mr-1.5" />
                        )}
                        <span className="max-[420px]:hidden">{isRunning ? t("actions.stop") : t("actions.run")}</span>
                    </Button>
                    {!isRunning && hasRunOptions && (
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    size="sm"
                                    variant="default"
                                    className="rounded-l-none border-l border-l-primary-foreground/20 px-1.5 max-sm:h-8"
                                    disabled={isLoading}
                                >
                                    <ChevronDown className="h-4 w-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="max-h-60 overflow-y-auto">
                                {win32Executables.map((exe, idx) => (
                                    <DropdownMenuItem
                                        key={idx}
                                        onClick={() => onStart(game, exe.name)}
                                        className="flex-col items-start gap-0 text-xs font-mono cursor-pointer"
                                    >
                                        <span>{exe.name}</span>
                                        {(customArguments ?? exe.arguments) && (
                                            <span className="text-[10px] text-muted-foreground">{customArguments ?? exe.arguments}</span>
                                        )}
                                    </DropdownMenuItem>
                                ))}
                                {hasSteam && (
                                    <DropdownMenuItem
                                        onClick={() => onStart(game, undefined, true)}
                                        className="text-xs cursor-pointer"
                                    >
                                        <Gamepad2 className="h-4 w-4 mr-1.5" />
                                        {t("gameCard.runViaSteam")}
                                    </DropdownMenuItem>
                                )}
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => setArgumentsOpen(true)} className="text-xs cursor-pointer">
                                    <SquareTerminal className="h-4 w-4 mr-1.5" />
                                    {t("gameCard.arguments")}
                                    {customArguments !== undefined && (
                                        <span className="ml-auto pl-3 text-[10px] text-primary">{t("gameCard.argumentsCustom")}</span>
                                    )}
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                </div>
            </div>
            {argumentsOpen && (
                <ArgumentsDialog game={game} saved={customArguments} onClose={() => setArgumentsOpen(false)} />
            )}
        </div>
    )
})
