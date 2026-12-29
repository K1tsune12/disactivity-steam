import { invoke } from "@tauri-apps/api/core"
import { open } from "@tauri-apps/plugin-dialog"
import { IS_LINUX } from "@/linux/platform"

/** Built-in choices, all from C:\Windows\Media so nothing has to ship with the app */
export const SOUND_PRESETS = [
    { id: "calendar", file: "Windows Notify Calendar.wav" },
    { id: "notify", file: "Windows Notify System Generic.wav" },
    { id: "message", file: "Windows Notify Messaging.wav" },
    { id: "tada", file: "tada.wav" },
    { id: "chimes", file: "chimes.wav" },
    { id: "alarm", file: "Alarm01.wav" },
    { id: "ring", file: "Ring06.wav" },
] as const

export const DEFAULT_SOUND = SOUND_PRESETS[0].file

export function findSoundPreset(sound: string) {
    return SOUND_PRESETS.find((preset) => preset.file === sound)
}

/** File name shown for a sound picked by the user */
export function soundFileName(sound: string): string {
    return sound.split(/[\\/]/).pop() || sound
}

/** Formats played by the web view; .wav and the Windows presets use the Windows player */
const WEB_AUDIO_TYPES: Record<string, string> = {
    mp3: "audio/mpeg",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    opus: "audio/ogg",
    m4a: "audio/mp4",
    aac: "audio/aac",
    flac: "audio/flac",
    webm: "audio/webm",
}

export const SOUND_FILE_EXTENSIONS = ["wav", ...Object.keys(WEB_AUDIO_TYPES)]

let playing: HTMLAudioElement | null = null
let playingUrl: string | null = null

/** Stop the sound that is playing and free its file (it holds the whole file in memory) */
function stopPlaying() {
    playing?.pause()
    playing = null
    if (playingUrl) URL.revokeObjectURL(playingUrl)
    playingUrl = null
}

/** A preset file name or the full path of an audio file */
export async function playSound(sound: string): Promise<void> {
    const extension = sound.split(".").pop()?.toLowerCase() ?? ""
    const type = WEB_AUDIO_TYPES[extension]
    // On Linux the backend plays every format
    if (!type || IS_LINUX) {
        return invoke("play_sound", { sound })
    }

    const bytes = await invoke<ArrayBuffer>("read_sound_file", { path: sound })
    stopPlaying()
    const url = URL.createObjectURL(new Blob([bytes], { type }))
    const audio = new Audio(url)
    playing = audio
    playingUrl = url
    const done = () => {
        if (playing === audio) stopPlaying()
    }
    audio.addEventListener("ended", done, { once: true })
    audio.addEventListener("error", done, { once: true })
    try {
        await audio.play()
    } catch (error) {
        done()
        throw error
    }
}

export async function pickSoundFile(): Promise<string | null> {
    const selected = await open({
        multiple: false,
        directory: false,
        filters: [{ name: "Audio", extensions: SOUND_FILE_EXTENSIONS }],
    })
    return typeof selected === "string" ? selected : null
}
