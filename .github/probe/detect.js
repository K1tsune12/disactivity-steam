// Feeds Discord's own detector the way the client does, without any account.
// Usage: node detect.js <discord_utils.node> <detectable.json> <label> <seconds>
const fs = require("fs")
const [, , modulePath, listPath, label, seconds] = process.argv
const utils = require(modulePath)
const names = {}
const entries = []
for (const game of JSON.parse(fs.readFileSync(listPath, "utf8"))) {
    const byArgs = {}
    for (const exe of game.executables || []) (byArgs[exe.arguments || "null"] ??= []).push(exe.name)
    const skus = game.third_party_skus || []
    const add = (executables, cmdLine) => {
        const id = entries.length + 1
        names[id] = `${game.name} (${game.id})`
        entries.push({ name: game.name, id, executables, cmdLine, cmdline: cmdLine, thirdPartySkus: skus })
    }
    const groups = Object.keys(byArgs)
    if (groups.length) for (const args of groups) add(byArgs[args], args === "null" ? null : args)
    else if (skus.length) add([], null)
}
const start = Date.now()
const log = (...text) => console.log(`[${label} +${((Date.now() - start) / 1000).toFixed(1)}s]`, ...text)
log("exports:", Object.keys(utils).filter((k) => /game|observ|steam|candidate/i.test(k)).join(" "))
const mode = process.argv[6] || "plain"
utils.init?.({ logDirectory: `/tmp`, logLevel: 0 })
if (mode !== "plain") {
    utils.setProcessObserverUserId?.("1")
    utils.setCandidateGamesCallback?.((c) => log("CANDIDATES", c.length, JSON.stringify(c.map((x) => [x.name, x.exePath, x.pid, x.id])).slice(0, 1500)))
    utils.setGameDetectionCallback?.((...a) => log("DETECTION", JSON.stringify(a).slice(0, 600)))
    try {
        let ticks = 0
        utils.setObserverDebugCallback?.((d) => ticks++ < 4 && log("DEBUG", JSON.stringify(d).slice(0, 3500)), 3, 5)
    } catch (e) { log("debug callback failed", e.message) }
}
utils.setProcessObserverSteamSkuDetection?.(true)
utils.setGameDetectionErrorCallback?.((...error) => log("ERROR", JSON.stringify(error)))
if (mode === "tiny") entries.splice(0, entries.length, ...entries.filter((e) => /^(Hades|Factorio|Balatro|Symbiosis|Marathon|Garry.s Mod)$/.test(e.name)))
utils.setObservedGamesCallback2(entries, (games) => {
    log(`detected ${games.length}:`)
    for (const g of games) log("   ", names[g.id] || g.id, "|", g.exePath, "|", JSON.stringify({ distributor: g.distributor, sku: g.sku, hidden: g.hidden, isLauncher: g.isLauncher, pid: g.pid }))
})
log("observing", entries.length, "entries")
setTimeout(() => process.exit(0), Number(seconds) * 1000)
