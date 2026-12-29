// Runs the built app and checks that Discord's detection module sees its fake games.
// Usage: node test.mjs <AppImage> <detected.json> <output folder>
import { spawn } from "node:child_process"
import fs from "node:fs"

const [, , appImage, detectedPath, outDir] = process.argv
const DRIVER = "http://127.0.0.1:4455"
const HADES = "1402418342127472751"
const GAMES = {
    [HADES]: "Hades (win32 name)",
    "358422126602223616": "Factorio",
    "1209665818464358430": "Balatro (folder rule)",
    "356879032584896512": "Garry's Mod (arguments rule)",
    "1512296081889951806": "Symbiosis (Steam library)",
}
const MARATHON = "1451409609632911453"
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failures = 0
const check = (ok, name, detail = "") => {
    if (!ok) failures++
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` | ${detail}` : ""}`)
}
const detected = () => JSON.parse(fs.readFileSync(detectedPath, "utf8"))
async function waitFor(test, ms = 15000) {
    const end = Date.now() + ms
    while (Date.now() < end) {
        try {
            if (await test()) return true
        } catch {
            // Not ready yet
        }
        await sleep(250)
    }
    return false
}

const env = { ...process.env, TAURI_AUTOMATION: "true", TAURI_WEBVIEW_AUTOMATION: "true", APPIMAGE_EXTRACT_AND_RUN: "1" }
const driver = spawn("WebKitWebDriver", ["--port=4455"], { env, stdio: "inherit" })
async function request(method, path, body) {
    const response = await fetch(DRIVER + path, { method, body: body && JSON.stringify(body) })
    const { value } = await response.json()
    if (!response.ok) throw new Error(`${path}: ${JSON.stringify(value).slice(0, 400)}`)
    return value
}
let session
const run = (script, ...args) => request("POST", `/session/${session}/execute/sync`, { script, args })
async function invoke(command, args = {}) {
    const result = await request("POST", `/session/${session}/execute/async`, {
        script: `const done = arguments[2]
            window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1])
                .then((value) => done({ value }), (error) => done({ error: String(error) }))`,
        args: [command, args],
    })
    if (result.error) throw new Error(result.error)
    return result.value
}
async function screenshot(name) {
    fs.writeFileSync(`${outDir}/${name}.png`, Buffer.from(await request("GET", `/session/${session}/screenshot`), "base64"))
}

try {
    await waitFor(() => request("GET", "/status"))
    session = (
        await request("POST", "/session", {
            capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { binary: appImage, args: [] } } },
        })
    ).sessionId
    await request("POST", `/session/${session}/timeouts`, { script: 60000 })
    check(await waitFor(() => run("return !!document.querySelector('input') && document.body.innerText.includes('Hades') || document.querySelectorAll('button').length > 20"), 40000), "the app opens and lists games")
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
    const input = await request("POST", `/session/${session}/element`, { using: "css selector", value: "input" })
    await request("POST", `/session/${session}/element/${Object.values(input)[0]}/value`, { text: "Hades" })
    await sleep(1500)
    await screenshot("2-search")
    const clicked = await run(`
        const names = [...document.querySelectorAll("*")].filter((e) => !e.children.length && e.textContent.trim() === "Hades")
        for (const name of names) {
            for (let card = name; card && card !== document.body; card = card.parentElement) {
                const button = [...card.querySelectorAll("button")].find((b) => /^(Start|Run|Iniciar|Play)/i.test(b.innerText.trim()))
                if (button) { button.click(); return button.innerText }
            }
        }
        return [...document.querySelectorAll("button")].map((b) => b.innerText || b.ariaLabel).join("|")`)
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
    const appPids = fs.readdirSync("/proc").filter((pid) => {
        try {
            return /^\d+$/.test(pid) && fs.readlinkSync(`/proc/${pid}/exe`).endsWith("/usr/bin/disactivity-steam")
        } catch {
            return false
        }
    })
    check(appPids.length === 1, "the app's process is found", appPids.join(" "))
    check(detected().length === 5, "five games are running before the app is killed")
    for (const pid of appPids) process.kill(Number(pid), "SIGKILL")
    check(await waitFor(() => detected().length === 0), "every game ends when the app is killed", JSON.stringify(detected()))
} catch (error) {
    check(false, "test run", error.stack)
} finally {
    driver.kill()
}
console.log(failures ? `${failures} failed` : "all passed")
process.exit(failures ? 1 : 0)
