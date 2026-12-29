// Runs the built app and checks that Discord's detection module sees its fake games.
// Usage: node test.mjs <AppImage> <detected.json> <output folder>
import fs from "node:fs"
import { appPids, check, finish, openApp, waitFor } from "./lib.mjs"

const [, , appImage, detectedPath, outDir] = process.argv
const HADES = "1402418342127472751"
const GAMES = {
    [HADES]: "Hades (win32 name)",
    "358422126602223616": "Factorio",
    "1209665818464358430": "Balatro (folder rule)",
    "356879032584896512": "Garry's Mod (arguments rule)",
    "1512296081889951806": "Symbiosis (Steam library)",
}
const MARATHON = "1451409609632911453"
const detected = () => JSON.parse(fs.readFileSync(detectedPath, "utf8"))

let app
try {
    app = await openApp(appImage, outDir)
    const { invoke, screenshot, startFromInterface } = app
    await screenshot("1-list")
    const { games } = await invoke("fetch_games", { forceRefresh: false })
    const start = (id, useSteam = false) => {
        const game = games.find((g) => g.id === id)
        return invoke("start_game", {
            gameId: id,
            gameName: game.name,
            executables: game.executables || [],
            selectedExecutable: null,
            arguments: null,
            steamAppIds: (game.third_party_skus || []).filter((s) => s.distributor === "steam").map((s) => s.id),
            useSteam,
            hideWindow: false,
        })
    }

    // Hades through the interface: search, then the Start button of its card
    const clicked = await startFromInterface("Hades")
    check(await waitFor(async () => (await invoke("get_running_games")).some((g) => g.id === HADES)), "Hades starts from the interface", clicked)
    await screenshot("3-running")

    for (const id of Object.keys(GAMES)) if (id !== HADES) await start(id, GAMES[id].includes("Steam")).then((r) => console.log("     ", r.path, r.needs_discord_restart), (e) => check(false, `start ${GAMES[id]}`, e.message))
    for (const id of Object.keys(GAMES)) check(await waitFor(() => detected().includes(id)), `Discord detects ${GAMES[id]}`)

    // The library changes while Discord is already looking at it
    await start(MARATHON, true)
    check(await waitFor(() => detected().includes(MARATHON), 30000), "Discord detects a second Steam game without a restart")

    await invoke("stop_game", { gameId: HADES })
    check(await waitFor(() => !detected().includes(HADES)), "a stopped game is gone from Discord")
    check((await invoke("get_running_games")).length === 5, "the other games keep running")
    check(!fs.existsSync(`${process.env.HOME}/.steam`), "the real Steam folder is untouched")
    const favorite = await invoke("toggle_favorite", { gameId: HADES })
    check(favorite && (await invoke("get_favorites")).includes(HADES), "favorites are saved")

    // A crash of the app must not leave games behind
    const pids = appPids()
    check(pids.length === 1, "the app's process is found", pids.join(" "))
    check(detected().length === 5, "five games are running before the app is killed")
    for (const pid of pids) process.kill(Number(pid), "SIGKILL")
    check(await waitFor(() => detected().length === 0), "every game ends when the app is killed", JSON.stringify(detected()))
} catch (error) {
    check(false, "test run", error.stack)
} finally {
    app?.close()
}
finish()
