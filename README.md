<p align="center">
  <img src="public/icon.png" alt="Disactivity Steam Logo" width="128" height="128">
</p>

<h1 align="center">Disactivity Steam</h1>

<p align="center">
  <strong>Discord Activity Simulator with Steam library support</strong><br>
  Simulate game activity on Discord, including the newer games that Discord only detects through Steam.
</p>

<p align="center">
  <a href="https://github.com/K1tsune12/disactivity-steam/releases/latest">
    <img src="https://img.shields.io/github/v/release/K1tsune12/disactivity-steam?style=flat-square" alt="Latest Release">
  </a>
  <a href="https://github.com/K1tsune12/disactivity-steam/blob/master/LICENSE">
    <img src="https://img.shields.io/github/license/K1tsune12/disactivity-steam?style=flat-square" alt="License">
  </a>
</p>

---

## 📖 About

Disactivity Steam is a fork of [Disactivity](https://github.com/holasoyender/disactivity) by [holasoyender](https://github.com/holasoyender). The interface and the way you use it are the same. The difference is that it can also run games that the original app hides because Discord has no executable registered for them.

Most games added to Discord since 2025 (EA Sports FC 27, Madden NFL 27, NHL 27, College Football 27 and thousands of others) come from Discord's API with an empty executable list. Discord detects those games through the Steam library instead of the executable name, so faking an `.exe` does nothing for them. This fork adds a Steam library mode that covers them.

<p align="center">
  <img src="public/banner.png" alt="Disactivity Steam">
</p>

## ✨ Features

- 🎮 **Thousands of games**: browse and search Discord's whole detectable games list, each with its icon (looked up on Discord when the list has none)
- ⌨️ **Command-line arguments**: games Discord also recognizes by their command line (Garry's Mod, Team Fortress 2, Left 4 Dead 2, Half-Life 2) start with it, and each game's arguments can be edited or restored to Discord's in the Run button menu
- 🧩 **Steam library mode**: run games that have no executable on Discord's list, as long as they have a Steam ID
- 💾 **No download needed**: the game does not need to be installed, and it does not need to be in your Steam account
- ▶️ **Running now**: the games you start move to a section at the top of the list, oldest first
- ⭐ **Favorites**: favorite Steam games are prepared when the app opens, so one Discord restart covers all of them. The Running now and Favorites sections can be folded
- ⏱️ **Quest timer**: progress bar for quests of 15, 30, 45 or 60 minutes, or any length you add, with a notification and an optional action when it ends (stop the game, or stop it and close the app)
- 🔁 **Restart the time**: a button on a running game starts its quest timer over from zero, without stopping the game
- 📋 **Queue mode**: play saved lists of games one after another, each for the time you choose, with optional breaks. Off by default
- 🔌 **Scheduled close**: close Disactivity after a number of minutes, independent from the games
- 🔎 **Search and filter**: search by name, Discord ID, Steam ID or a pasted Steam link, or show only the games that run through the Steam library
- 🧹 **Clean taskbar**: optionally hide the fake game windows from the taskbar and Alt+Tab
- 📌 **System tray**: stop running games, start favorites and control the queue from the tray icon, with an option to close to the tray instead of quitting
- 🚀 **Start with the system**: start hidden in the tray at sign-in, and optionally start the queue
- 🔄 **Updates**: the installer, the portable exe and the AppImage all update themselves from this repository's releases, after asking you. Running games keep running through an update
- 🎨 **Appearance**: light or dark theme, a main color of your choice and transparency effects
- 🪟 **Window memory**: size, position and maximized state are kept between launches
- 📴 **Works offline**: when Discord's list can't be downloaded, the app opens with the last saved list and tells you how old it is
- 🗑️ **Automatic cleanup**: everything the app creates is removed when you stop a game or close the app. If the app crashes or is killed, the next launch takes over the fake games that are still running, timers included, and removes the rest
- 🐧 **Windows and Linux**: the same app on both, Steam Deck included. The Linux version is in beta, being tested on SteamOS and Bazzite
- 🌐 **Languages**: Portuguese (Brazil), English, Spanish, Traditional Chinese and Simplified Chinese, chosen in Settings or taken from the system

## 📸 Screenshots

| Game list | Steam library games |
|---|---|
| ![Game list](docs/screenshots/1-game-list.png) | ![Filter showing only Steam library games](docs/screenshots/2-steam-filter.png) |

| Settings: General | Settings: Timer |
|---|---|
| ![General settings: language, theme and transparency](docs/screenshots/3-settings-general.png) | ![Timer settings: duration, action, notification and sound](docs/screenshots/4-settings-timer.png) |

## 📥 Download

Get the latest version from the [Releases](https://github.com/K1tsune12/disactivity-steam/releases/latest) page.

- **Windows**: an installer, and a portable `.exe` that runs without installing
- **Linux and Steam Deck (beta)**: an `.AppImage` that runs without installing, see [Linux and Steam Deck](#-linux-and-steam-deck)

All of them update themselves, after asking you.

## 🐧 Linux and Steam Deck

> 🧪 **The Linux version is still being tested, on SteamOS (Steam Deck) and Bazzite.** Expect rough edges, and please [report problems](https://github.com/K1tsune12/disactivity-steam/issues). It is not confirmed yet whether Discord's PC quests count the time on Linux.

1. Download the `.AppImage` file, allow it to run (Properties > Permissions > Executable) and open it. On the Steam Deck, do it in Desktop Mode
2. **Open Discord first**, then start a game. The Discord desktop app is needed, as a Flatpak (like the one in the Steam Deck's Discover store) or installed another way

It is the same app as on Windows, with these differences:

- The fake games have no window, Discord does not need one on Linux
- With the Flatpak Discord, the games run inside Discord's own sandbox. Your real Steam library is not touched and Steam games need no Discord restart, but closing Discord also ends the games
- The games end when the app closes or crashes. After an update they start again, with the time they already had
- Transparency has Off and Glass, because Mica and Acrylic are effects of Windows
- The tray, closing to it and starting with the system depend on the desktop. Steam's Game Mode has none of them
- Vesktop and the browser version do not detect games the way Discord does, so they are not supported

Tested with the Flatpak Discord on:

| Device | System | Tested |
| --- | --- | --- |
| Steam Deck | SteamOS | Desktop Mode (X11 and Wayland): games, Steam games, timer, queue, tray and start at sign-in. Game Mode: opens and lists the games |
| PlayStation 5 with Linux | Bazzite | Desktop Mode (Wayland): games and tray. Game Mode: games and Steam games |

## 🎮 How to use

1. Open Disactivity Steam
2. Search for a game and click **Run**
3. Discord shows that you are playing it
4. Click **Stop** when you are done

Games marked with a blue **Steam** tag run in Steam library mode. The first time Discord sees one of them it may need a restart, because Discord reads the Steam library only when it starts. When that happens the app shows a notice with a **Restart Discord** button. Steam can stay open or closed, it makes no difference.

Games that have both an executable and a Steam ID show a **Run via Steam library** option in the arrow menu next to the Run button.

The gear button in the title bar opens **Settings**, a full window screen with tabs:

| Option | What it does |
|---|---|
| Language | Portuguese (Brazil), English, Spanish, Traditional Chinese or Simplified Chinese |
| Quest timer | Progress bar of 15, 30, 45 or 60 minutes, or off. Other lengths can be added and stay saved in the list |
| Notify when the timer ends | Windows notification when the timer is reached |
| Play a sound | Sound when the timer ends: Reminder, Notification, Message, Tada, Chimes, Alarm, Ringtone (Windows sounds) or your own audio file (wav, mp3, ogg, m4a, flac) |
| When the timer ends | Do nothing, stop the game, or stop the game and close Disactivity (only when no other game is running) |
| Close Disactivity | Closes the app after the minutes you choose, stopping every game. Only for the current session |
| Hide game windows from the taskbar | The fake windows still exist (Discord needs them) but stay out of the taskbar and Alt+Tab |
| Close to the system tray | The close button hides the app; quit from the tray icon |
| Start with Windows | Starts the app hidden in the tray when you sign in to Windows |
| Theme | Light or dark, remembered between launches |
| Main color | Color of the Run buttons, selected options and progress bars |
| Transparency | Off (solid), Glass (desktop visible behind the window), Mica (Windows 11) or Acrylic |
| Updates | Check for a new version when the app opens, or check by hand. The app always asks before updating and restarting |
| Queue | Turns queue mode on, with the time per game, the break between games, what to do at the end (nothing or close Disactivity) and whether to start it when Windows starts the app |

The filter button next to the search shows only Steam library games. Pasting a Steam store link or a `steam://` link in the search finds that exact game.

### 📋 Queue mode

With queue mode on (Settings > Queue), a panel above the games plays a list of games one after another:

1. Click the list button on a game card to add it to the active list. The number on the button is its place in the list
2. Click **Start queue**. Each game runs for the time set in Settings, then the next one starts, after the break if there is one
3. **Skip** ends the current turn now, **Stop queue** stops it

The arrow next to the list name creates, renames, clears and deletes lists, and switches between them. Games can be moved up and down or removed while the queue runs. The queue only stops the games it started: a game that was already running when its turn came keeps running afterwards. When queue mode is off, nothing about it shows and the app works as before.

## 🚀 How it works

### Games with an executable (same as the original)

1. The app fetches the detectable games list from Discord's API
2. It creates a small process with the exact executable name Discord expects
3. Discord scans running processes, finds the name and shows the activity
4. The temporary files are deleted when you stop

### Steam library mode

Discord also maps processes to games through the Steam library. When a process runs from inside `steamapps/common/<game folder>`, Discord reads the game's `appmanifest` to find its Steam app ID and links it to the Discord game through the Steam ID listed in its API. The game also has to be listed in Steam's `libraryfolders.vdf`.

When you run one of these games, Disactivity Steam:

1. Checks whether the game is really installed in one of your Steam libraries. If it is, it uses that folder and does not touch any Steam file
2. If not, it writes an `appmanifest_<id>.acf` marked as installed (so Steam does not try to download anything), adds the app ID to `libraryfolders.vdf` and creates the game folder
3. Starts the fake process from `<game folder>/_disactivity/`
4. When you close the app (or unfavorite a game that never ran), removes exactly what it created. A game that ran stays listed until then, so stopping and starting it again needs no new Discord restart

What was created is also saved to `%APPDATA%\disactivity\disactivity_steam_sessions.json`, so if the app is killed or crashes, the next launch takes over the games that are still running and cleans up the rest. While games are running, the app checks every minute that its entries are still there and puts them back if Steam rewrote its files.

## 🔧 Building from source

### Requirements

- [Node.js](https://nodejs.org/) (npm) or [Bun](https://bun.sh/)
- [Rust](https://www.rust-lang.org/tools/install) (stable, MSVC toolchain)
- [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with the "Desktop development with C++" workload

### Steps

```bash
git clone https://github.com/K1tsune12/disactivity-steam.git
cd disactivity-steam
npm install

# The fake game process is embedded in the app, so build it first
cd src-tauri/slave
cargo build --release
cd ../..

# Development
npm run tauri dev

# Production (portable exe in src-tauri/target/release, installer in src-tauri/target/release/bundle)
npm run tauri build
```

### Automatic builds

The [Build workflow](.github/workflows/build.yml) compiles the app for Windows and Linux on GitHub, from the same code, so nothing needs to be installed to get a new version:

- every push to `dev` builds the Windows installer, the portable exe and the Linux AppImage, and keeps them together as an artifact on the workflow run, for testing
- the AppImage is also checked against Discord's own game detection (see `.github/linux-test`)
- pushing a tag such as `v1.1.0` publishes them as a release, with the notes from `RELEASE_NOTES.md` and the `latest.json` used by the updater

The installer is signed for the updater with a key stored in the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. A fork of this project needs its own key (`npx tauri signer generate`) and its own `pubkey` and endpoint in `src-tauri/tauri.conf.json`.

## 📁 Project structure

```
disactivity-steam/
├── src/                    # Frontend (React + TypeScript)
│   ├── components/         # UI components
│   ├── i18n/locales/       # Translations
│   └── lib/                # Utilities
├── src-tauri/              # Backend (Rust + Tauri)
│   ├── src/                # Rust source, including Steam library mode
│   ├── slave/              # The fake game process
│   └── icons/              # Application icons
└── public/                 # Static assets
```

## 🔀 Changes from the original

- Steam library mode for games without executables (they were filtered out before)
- Favorite Steam games are prepared at startup to avoid one Discord restart per game
- **Restart Discord** button
- Automatic executable selection now prefers the game over its launcher (it picked the launcher for games like Baldur's Gate 3 and League of Legends)
- A failure loading Discord's non-games list no longer breaks the whole game list
- Window size and position are remembered
- Settings menu with language, quest timer, window and tray options
- Quest timer notification and automatic stop
- Option to hide the fake game windows from the taskbar
- System tray icon
- Steam games filter, and search by Steam ID or link
- Automatic updates from this fork's releases, for the installer and the portable exe, after asking
- Queue mode with saved lists
- Running games shown on top, foldable Running now and Favorites sections
- Games left running by a crash or an update are taken over instead of stopped
- Restart a running game's quest time
- Command-line arguments per game, filled in from Discord's list
- Icons for the games Discord lists without one
- Tray menu with running games, favorites and the queue
- Start with Windows
- Choice of main color
- Portuguese (Brazil), Traditional Chinese and Simplified Chinese translations
- Steam is also found through the machine-wide install path when the user entry is missing


## 🛡️ Privacy and safety

- No data collection
- The only network requests go to Discord's public API (games list and icons)
- Steam files are only changed in Steam library mode, and only to add and later remove the entries described above

## ⚠️ Disclaimer

This project is not affiliated with Discord or Valve. Simulating game activity goes against Discord's Terms of Service, so use it at your own risk.

## 📄 License

MIT, see [LICENSE](LICENSE). Based on [Disactivity](https://github.com/holasoyender/disactivity), Copyright (c) 2026 holasoyender.

## 🤝 Credits

- [holasoyender](https://github.com/holasoyender), author of the original Disactivity
- [K1tsune12](https://github.com/K1tsune12), Steam library mode and the other changes in this fork
- [kevenemanuel773-tech](https://github.com/kevenemanuel773-tech/disactivitybetter), Portuguese translation and the settings menu this fork's version is based on
- [Neo1102](https://github.com/Neo1102), [Traditional Chinese translation](https://github.com/holasoyender/disactivity/pull/6) this fork's version started from
