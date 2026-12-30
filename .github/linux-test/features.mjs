// Checks the rest of the app on Linux: tray, notifications, sounds, timer, sign-in start,
// updates, and a Discord that is installed without Flatpak.
// Usage: node features.mjs <AppImage> <its .sig file> <work folder> <output folder>
import { execFileSync, spawn } from "node:child_process"
import fs from "node:fs"
import https from "node:https"
import path from "node:path"
import { appPids, check, finish, openApp, sleep, waitFor } from "./lib.mjs"

const [, , appImage, signaturePath, work, outDir] = process.argv
const here = import.meta.dirname
const HADES = "1402418342127472751"
const SYMBIOSIS = "1512296081889951806"
const UPDATE_PORT = 8443
const config = `${process.env.HOME}/.config`
const read = (file, fallback) => {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8"))
    } catch {
        return fallback
    }
}
const detected = () => read(`${work}/detected.json`, [])
const notifications = () => read(`${work}/notifications.json`, [])
const played = () => fs.readFileSync(`${work}/played.log`, "utf8").trim().split("\n").filter(Boolean)
const desktop = (...args) => execFileSync("python3", [`${here}/desktop.py`, ...args], { encoding: "utf8" })
const trayMenu = () => JSON.parse(desktop("menu", `${work}/items.json`))
const trayClick = (text) => desktop("click", `${work}/items.json`, text)
const visible = () => {
    try {
        return execFileSync("xdotool", ["search", "--onlyvisible", "--name", "^Disactivity Steam$"], { encoding: "utf8" }).trim() !== ""
    } catch {
        return false
    }
}
const discordPids = () => {
    try {
        return execFileSync("pgrep", ["-x", "Discord"], { encoding: "utf8" }).trim().split("\n")
    } catch {
        return []
    }
}

// The new "version" is the same file, signed as 99.0.0
const update = { version: "99.0.0", file: fs.readFileSync(appImage), signature: fs.readFileSync(signaturePath, "utf8").trim() }
https
    .createServer({ key: fs.readFileSync(`${work}/key.pem`), cert: fs.readFileSync(`${work}/cert.pem`) }, (request, response) => {
        if (request.url !== "/latest.json") return response.end(update.file)
        const url = `https://localhost:${UPDATE_PORT}/app.AppImage`
        response.end(JSON.stringify({ version: update.version, platforms: { "linux-x86_64": { signature: update.signature, url } } }))
    })
    .listen(UPDATE_PORT)

let app
try {
    fs.writeFileSync(`${work}/played.log`, "")
    app = await openApp(appImage, outDir, { NODE_OPTIONS: process.env.DISCORD_NODE_OPTIONS, DISACTIVITY_UPDATE_ENDPOINT: `https://localhost:${UPDATE_PORT}/latest.json` })
    const { run, invoke, screenshot, startFromInterface } = app
    const settings = (values) =>
        run(
            `const saved = JSON.parse(localStorage.getItem("disactivitySettings") || "{}")
            localStorage.setItem("disactivitySettings", JSON.stringify({ ...saved, ...arguments[0] }))`,
            values
        )
    const reload = async () => {
        await app.reload()
        await waitFor(() => run("return document.querySelectorAll('button').length > 20"))
    }
    const running = async () => (await invoke("get_running_games")).map((game) => game.id)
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

    // Tray
    check(await waitFor(() => trayMenu().includes("Quit")), "the tray icon has its menu", trayMenu().join(", "))
    check(await invoke("tray_available"), "the app sees the tray")

    // A one-minute timer that stops the game, checked at the end
    await settings({ questTimerMinutes: 1, customTimerOptions: [1], timerEndAction: "stop", closeToTray: true })
    await reload()
    await startFromInterface("Hades")
    check(await waitFor(async () => (await running()).includes(HADES)), "Hades starts from the interface")
    const timerStart = Date.now()
    check(await waitFor(() => detected().includes(HADES)), "a Discord without Flatpak detects Hades")
    check(await waitFor(() => trayMenu().includes("Stop Hades")), "the tray lists the running game")

    // Close to the tray and back
    const close = () => run("[...document.querySelectorAll('header button')].pop().click()")
    check(visible(), "the window is visible")
    await close()
    check(await waitFor(() => !visible()), "the close button hides the window in the tray")
    check((await running()).includes(HADES), "the game keeps running in the tray")
    trayClick("Show")
    check(await waitFor(visible), "Show in the tray brings the window back")

    // Notifications and sounds
    const title = `It's "A & B" 'c' \\ é`
    await invoke("show_notification", { title, body: "1 < 2 & 3" })
    const shown = notifications().at(-1)
    check(shown?.title === title && shown.body === "1 &lt; 2 &amp; 3", "a notification with any text", JSON.stringify(shown))
    check(fs.existsSync(shown?.icon ?? ""), "the notification has the app's icon")
    for (const sound of ["Windows Notify Calendar", "Windows Notify System Generic", "Windows Notify Messaging", "tada", "chimes", "Alarm01", "Ring06"]) {
        await invoke("play_sound", { sound: `${sound}.wav` })
        const file = played().at(-1)
        const seconds = Number(execFileSync("soxi", ["-D", file], { encoding: "utf8" }))
        const volume = execFileSync("bash", ["-c", 'sox "$1" -n stat 2>&1 | grep "Maximum amplitude"', "", file], { encoding: "utf8" })
        check(file.endsWith(`${sound}.wav`) && seconds > 0.3 && seconds < 8 && /0\.[3-6]/.test(volume), `sound ${sound}`, `${seconds} s`)
    }
    const own = `${work}/my sound.ogg`
    execFileSync("sox", ["-n", own, "synth", "0.5", "sine", "440"])
    await invoke("play_sound", { sound: own })
    check(played().at(-1) === own, "the user's own sound")
    check(await invoke("play_sound", { sound: "/missing.mp3" }).then(() => false, () => true), "a missing sound is an error")

    // Settings
    await run("document.querySelector('[aria-label=\"Open settings\"]').click()")
    await sleep(800)
    await screenshot("features-settings")
    const texts = await run("return document.body.innerText")
    check(texts.includes("System") && texts.includes("Glass") && !/Mica|Windows/.test(texts), "the settings have the Linux texts")
    await run(`const tab = [...document.querySelectorAll('[role=tab]')].find((t) => t.innerText.trim() === "System")
        tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); tab.click()`)
    await sleep(500)
    await screenshot("features-system")
    check((await run("return document.body.innerText")).includes("Start with the system"), "the System tab opens")

    // Start at sign-in
    const entry = `${config}/autostart/com.k1tsune12.disactivitysteam.desktop`
    check(!(await invoke("get_autostart")), "sign-in start is off at first")
    await invoke("set_autostart", { enabled: true })
    check(await invoke("get_autostart"), "sign-in start turns on")
    execFileSync("desktop-file-validate", [entry], { stdio: "inherit" })
    await invoke("set_autostart", { enabled: false })
    check(!fs.existsSync(entry) && !(await invoke("get_autostart")), "sign-in start turns off")
    await invoke("set_autostart", { enabled: true })

    // Steam mode with the real library: needs Discord to restart, and the app does it
    const library = `${process.env.HOME}/.steam/steam/steamapps/libraryfolders.vdf`
    const original = fs.readFileSync(`${work}/libraryfolders.vdf`, "utf8")
    const steam = await start(SYMBIOSIS, true)
    check(steam.needs_discord_restart && fs.readFileSync(library, "utf8") !== original, "Steam mode adds the game to the real library")
    const before = discordPids()
    await invoke("restart_discord")
    check(
        await waitFor(() => discordPids().length === 1 && discordPids()[0] !== before[0]),
        "Discord restarts",
        `${before} -> ${discordPids()}`
    )
    check(await waitFor(() => detected().includes(SYMBIOSIS) , 20000), "the restarted Discord detects the Steam game")

    // The timer
    await sleep(Math.max(0, 62000 - (Date.now() - timerStart)))
    check(await waitFor(async () => !(await running()).includes(HADES)), "the timer stops the game")
    check(await waitFor(() => notifications().at(-1)?.title === "Hades"), "the timer notifies", JSON.stringify(notifications().at(-1)))
    check(played().at(-1).endsWith("Windows Notify Calendar.wav"), "the timer plays its sound")

    // The timer stops every game after its minute, and the Steam game gets there during the
    // update: from here on it has to be out of the way
    await settings({ questTimerMinutes: Number(process.env.TIMER_AFTER || 60), customTimerOptions: [1, 2], timerEndAction: "stop", closeToTray: true })

    // Updates: one that is not signed by the project, then a good one
    await start(HADES)
    const info = await invoke("check_update")
    check(info?.version === "99.0.0", "an update is found", JSON.stringify(info))
    const good = update.file
    const inode = fs.statSync(appImage).ino
    const install = () =>
        run(`window.updateError = null
            const internals = window.__TAURI_INTERNALS__
            const channel = internals.transformCallback(() => {})
            internals.invoke("install_update", { onProgress: "__CHANNEL__:" + channel }).catch((error) => { window.updateError = String(error) })`)
    update.file = Buffer.concat([good, Buffer.from("changed")])
    await install()
    check(await waitFor(() => run("return window.updateError"), 30000), "a changed update is refused", await run("return window.updateError"))
    check(fs.statSync(appImage).ino === inode && fs.statSync(appImage).size === good.length, "the app's file is untouched")
    update.file = good
    update.version = "98.0.0"
    await invoke("check_update")
    await install()
    check(await waitFor(() => run("return window.updateError"), 30000), "an update signed as another version is refused", await run("return window.updateError"))
    update.version = "99.0.0"
    await invoke("check_update")
    const oldPid = appPids()[0]
    await install()
    check(await waitFor(() => appPids().length === 1 && appPids()[0] !== oldPid, 40000), "the updated app opens", `${oldPid} -> ${appPids()} ${await run("return window.updateError").catch(() => "")}`)
    check(fs.statSync(appImage).ino !== inode, "the AppImage was replaced")
    // Discord still lists the games of the old version for a moment, so ask the new one first
    const resumed = () => ["Stop Hades", "Stop Symbiosis"].every((text) => trayMenu().includes(text))
    check(await waitFor(resumed, 20000), "the updated app has the games running")
    check(!fs.existsSync(`${config}/disactivity/resume_after_update.json`), "the list of games to start again is gone")
    // Discord looks every five seconds. The first look replaces the list of the old version, and
    // can fall between the two versions, when no game runs: then only the next one has them.
    const updated = Date.now()
    await sleep(6000)
    const first = detected()
    const both = () => detected().includes(HADES) && detected().includes(SYMBIOSIS)
    check(await waitFor(both, 14000), "Discord detects them after the update", `first ${first.length}, then ${detected().length} after ${Date.now() - updated} ms`)

    // TEMPORARY PROOF
    if (process.env.TIMER_AFTER) {
        console.log("proof: before", JSON.stringify(detected()), JSON.stringify(trayMenu()))
        await sleep(75000)
        console.log("proof: after", JSON.stringify(detected()), JSON.stringify(trayMenu()), JSON.stringify(notifications().at(-1)))
    }

    // Quit from the tray, then what the desktop does at sign-in
    trayClick("Quit")
    check(await waitFor(() => appPids().length === 0), "Quit in the tray closes the app")
    check(await waitFor(() => detected().length === 0), "its games end too")
    check(fs.readFileSync(library, "utf8") === original, "the real Steam library is as it was")
    console.log(fs.readFileSync(entry, "utf8"))
    spawn("gio", ["launch", entry], { detached: true, stdio: ["ignore", "inherit", "inherit"] }).unref()
    check(await waitFor(() => appPids().length === 1, 20000), "the sign-in entry opens the app", path.basename(appImage))
    await sleep(6000)
    check(appPids().length === 1 && !visible(), "it starts hidden in the tray")
    trayClick("Show")
    check(await waitFor(visible), "and opens from there")
    trayClick("Quit")
    check(await waitFor(() => appPids().length === 0), "and quits")
} catch (error) {
    check(false, "test run", error.stack)
} finally {
    app?.close()
}
finish()
