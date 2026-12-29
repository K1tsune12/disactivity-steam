// Helpers of the Linux tests: drives the built app with WebKitWebDriver
import { spawn } from "node:child_process"
import fs from "node:fs"

export const DRIVER = "http://127.0.0.1:4455"
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failures = 0
export const check = (ok, name, detail = "") => {
    if (!ok) failures++
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` | ${detail}` : ""}`)
}

/** Prints the result and ends the test */
export function finish() {
    console.log(failures ? `${failures} failed` : "all passed")
    process.exit(failures ? 1 : 0)
}

export async function waitFor(test, ms = 15000) {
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

/** Process IDs of the app, which runs from the AppImage's folder */
export function appPids() {
    return fs.readdirSync("/proc").filter((pid) => {
        try {
            return /^\d+$/.test(pid) && fs.readlinkSync(`/proc/${pid}/exe`).endsWith("/usr/bin/disactivity-steam")
        } catch {
            return false
        }
    })
}

export async function openApp(appImage, outDir, extraEnv = {}) {
    const env = { ...process.env, ...extraEnv, TAURI_AUTOMATION: "true", TAURI_WEBVIEW_AUTOMATION: "true" }
    const driver = spawn("WebKitWebDriver", ["--port=4455"], { env, stdio: "inherit" })
    async function request(method, path, body) {
        const response = await fetch(DRIVER + path, { method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(65000) })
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
    await waitFor(() => request("GET", "/status"))
    session = (
        await request("POST", "/session", {
            capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { binary: appImage, args: [] } } },
        })
    ).sessionId
    await request("POST", `/session/${session}/timeouts`, { script: 60000 })
    const ready = "return document.querySelectorAll('button').length > 20"
    check(await waitFor(() => run(ready), 40000), "the app opens and lists games")
    /** Types in the search box and starts the game with the Start button of its card */
    async function startFromInterface(name) {
        const input = await request("POST", `/session/${session}/element`, { using: "css selector", value: "input" })
        const element = `/session/${session}/element/${Object.values(input)[0]}`
        await request("POST", `${element}/clear`, {})
        await request("POST", `${element}/value`, { text: name })
        await sleep(1500)
        return run(
            `for (const title of [...document.querySelectorAll("h3")].filter((e) => e.textContent.trim() === arguments[0])) {
                const button = [...title.closest(".rounded-lg").querySelectorAll("button")].find((b) => b.innerText.trim() === "Run")
                if (button) { button.click(); return button.innerText }
            }`,
            name
        )
    }
    return { run, invoke, screenshot, startFromInterface, close: () => driver.kill(), reload: () => request("POST", `/session/${session}/refresh`, {}) }
}
