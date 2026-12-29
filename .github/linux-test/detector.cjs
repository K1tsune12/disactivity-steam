// Stands in for the Discord client: feeds Discord's own detection module the public
// games list, the same way the client does, without any account. Every change is written
// to a file as a JSON list of game IDs.
// Usage: node detector.cjs <discord_utils.node> <detectable.json> <output.json>, or loaded
// with NODE_OPTIONS=--require and the same three in DETECTOR_ARGS (a JSON list).
const fs = require("fs")
const [modulePath, listPath, outputPath] = JSON.parse(process.env.DETECTOR_ARGS || "null") ?? process.argv.slice(2)
// The module expects Discord to have loaded this library
try {
    process.dlopen({ exports: {} }, "libXi.so.6", require("os").constants.dlopen.RTLD_NOW | require("os").constants.dlopen.RTLD_GLOBAL)
} catch {
    // Loaded, but it is not a Node module
}
const utils = require(modulePath)
const ids = {}
const entries = []
for (const game of JSON.parse(fs.readFileSync(listPath, "utf8"))) {
    const byArguments = {}
    for (const exe of game.executables || []) (byArguments[exe.arguments || ""] ??= []).push(exe.name)
    const thirdPartySkus = game.third_party_skus || []
    const add = (executables, cmdLine) => {
        const id = entries.length + 1
        ids[id] = game.id
        entries.push({ name: game.name, id, executables, cmdLine, cmdline: cmdLine, thirdPartySkus })
    }
    const groups = Object.entries(byArguments)
    if (groups.length) for (const [args, names] of groups) add(names, args || null)
    else if (thirdPartySkus.length) add([], null)
}
utils.init()
utils.setProcessObserverUserId("1")
utils.setObservedGamesCallback2(entries, (games) => {
    for (const game of games) console.log("detected", ids[game.id], game.exePath, game.sku || "")
    console.log("total", games.length)
    fs.writeFileSync(outputPath, JSON.stringify(games.map((game) => ids[game.id])))
})
utils.setGameDetectionCallback(() => {})
// Has to come after the games: without it the module never looks at the processes
utils.setGameDetectionErrorCallback((...error) => console.log("error", JSON.stringify(error)))
fs.writeFileSync(outputPath, "[]")
setInterval(() => {}, 1000)
