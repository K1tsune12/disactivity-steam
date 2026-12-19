import { useSyncExternalStore } from "react"
import { Channel, invoke } from "@tauri-apps/api/core"
import { toast } from "sonner"
import { Translated } from "@/components/translated"

/** Update state shared by the title bar button and the Updates section in Settings */
export type UpdateStatus =
    | { kind: "idle" }
    | { kind: "checking" }
    | { kind: "upToDate" }
    | { kind: "available"; version: string }
    | { kind: "installing"; version: string; progress: number }
    | { kind: "checkFailed" }
    | { kind: "installFailed"; error: string }

interface UpdateInfo {
    version: string
    current_version: string
    portable: boolean
}

const UPDATE_PROMPT_ID = "update-prompt"

let status: UpdateStatus = { kind: "idle" }
const listeners = new Set<() => void>()

function setStatus(next: UpdateStatus) {
    status = next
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

export function useUpdateStatus(): UpdateStatus {
    return useSyncExternalStore(
        subscribe,
        () => status
    )
}

/** Looks for a newer release (the installer and the portable exe each get their own).
 *  Returns the new version, or null when up to date or the check failed. A silent check
 *  (on startup) that fails leaves no error behind, so being offline doesn't nag. */
export async function checkForUpdate({ silent = false } = {}): Promise<string | null> {
    if (status.kind === "checking" || status.kind === "installing") return null
    setStatus({ kind: "checking" })
    try {
        const info = await invoke<UpdateInfo | null>("check_update")
        setStatus(info ? { kind: "available", version: info.version } : { kind: "upToDate" })
        return info?.version ?? null
    } catch (error) {
        console.error("Update check failed:", error)
        setStatus(silent ? { kind: "idle" } : { kind: "checkFailed" })
        return null
    }
}

/** Downloads and installs the update found by checkForUpdate, then the app restarts.
 *  Only comes back if something failed. */
export async function installUpdate() {
    if (status.kind !== "available") return
    const version = status.version
    toast.dismiss(UPDATE_PROMPT_ID)
    setStatus({ kind: "installing", version, progress: 0 })
    const onProgress = new Channel<number>((progress) => {
        if (status.kind === "installing") setStatus({ ...status, progress })
    })
    try {
        await invoke("install_update", { onProgress })
    } catch (error) {
        console.error("Update install failed:", error)
        setStatus({ kind: "installFailed", error: String(error) })
        toast.error(<Translated text={{ key: "updates.installFailed", values: { error: String(error) } }} />)
    }
}

/** Asks whether to update now. Stays until answered; "Not now" keeps the title bar
 *  button, so the update can still be installed later. */
export function showUpdatePrompt(version: string) {
    toast.info(<Translated text={{ key: "updates.prompt.title", values: { version } }} />, {
        id: UPDATE_PROMPT_ID,
        description: <Translated text={{ key: "updates.prompt.description" }} />,
        duration: Infinity,
        action: {
            label: <Translated text={{ key: "updates.prompt.confirm" }} />,
            onClick: () => void installUpdate(),
        },
        cancel: {
            label: <Translated text={{ key: "updates.prompt.cancel" }} />,
            onClick: () => {},
        },
    })
}
