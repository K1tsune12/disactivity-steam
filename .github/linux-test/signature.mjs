// Usage: node signature.mjs <file> <file.sig> <tauri.conf.json>
//            checks the signature with the public key the app has
//        node signature.mjs --replace <program> <tauri.conf.json> <key.pub>
//            puts another public key in a built program
import crypto from "node:crypto"
import fs from "node:fs"

const [first, second, third, fourth] = process.argv.slice(2)
const projectKey = (path) => JSON.parse(fs.readFileSync(path, "utf8")).plugins.updater.pubkey
// Both are base64 of a text file whose second line is base64 again
const secondLine = (text) => Buffer.from(Buffer.from(text, "base64").toString().split("\n")[1], "base64")

if (first === "--replace") {
    const program = fs.readFileSync(second)
    const from = Buffer.from(projectKey(third))
    const to = Buffer.from(fs.readFileSync(fourth, "utf8").trim())
    if (from.length !== to.length) throw new Error(`the keys have ${from.length} and ${to.length} characters`)
    let replaced = 0
    for (let at = program.indexOf(from); at >= 0; at = program.indexOf(from, at + 1)) {
        to.copy(program, at)
        replaced++
    }
    if (!replaced) throw new Error("the program does not have the project's key")
    fs.writeFileSync(second, program)
} else {
    // Two letters and eight bytes of key number come first in both
    const key = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), secondLine(projectKey(third)).subarray(10)])
    const hash = crypto.createHash("blake2b512").update(fs.readFileSync(first)).digest()
    const signature = secondLine(fs.readFileSync(second, "utf8")).subarray(10)
    const ok = crypto.verify(null, hash, crypto.createPublicKey({ key, format: "der", type: "spki" }), signature)
    console.log(`${ok ? "ok  " : "FAIL"} the project's key signed the app`)
    if (!ok) process.exit(1)
}
