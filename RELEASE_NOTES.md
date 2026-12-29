This release gathers everything since 1.4.0.

## 1.5.2

### ✨ What's new
- 🌐 **Traditional and Simplified Chinese**: the whole app, its notifications and the tray menu are now available in 繁體中文 and 简体中文. The app follows the system language (Traditional for Taiwan, Hong Kong and Macau) and both can be picked in Settings. Traditional Chinese starts from the translation by [Neo1102](https://github.com/Neo1102). Corrections from native speakers are welcome.

### 🐛 Fixes
- The page is marked with the right language from the start, instead of English until the language was changed. This also makes Windows use the right font for Chinese.

## 1.5.1

### 🔒 Security
- Every vulnerability known at release in the app's libraries is fixed: Tauri moved from 2.9 to 2.13, and the updater, the TLS stack, the interface libraries and the build tools were updated.
- Smaller footprint: a library that is no longer maintained (chrono) and a command-line tool the app did not need (shadcn) are gone.

## 1.5.0

### ✨ What's new
- 🔁 **Restart the time**: a button next to a running game's time starts its quest timer over from zero. The game keeps running and Discord keeps the progress it already counted.
- ⌨️ **Command-line arguments**: games that Discord only recognizes with the right command line, like Garry's Mod, Team Fortress 2, Left 4 Dead 2 and Half-Life 2, now start with it. **Arguments…**, in the arrow next to Run, edits it or restores Discord's.
- 🖼️ **Icons for every game**: games that Discord lists without an icon no longer show a gray placeholder.
- 🧩 **Steam library mode, fewer Discord restarts**: a Steam game that ran stays listed until the app closes, so starting it again no longer asks for another Discord restart.

### 🐛 Fixes
- Stopping a game no longer shows a wrong "closed outside Disactivity" message now and then.
- One unexpected entry in Discord's games list no longer makes the whole list fail to load.
- The page buttons at the bottom of the list follow the app language.
- Faster and lighter, with the icons of the page on screen loading first.

## 1.4.0

### ✨ What's new
- ▶️ **Running now**: running games move to a section at the top of the list, and the footer shows how many there are.
- 🔽 **Foldable sections**: click the Running now or Favorites header to fold it. The app remembers it.
- 🛟 **Games survive a crash or an update**: the next launch takes over the fake games that are still running, with their timers, instead of stopping them.

### 🐛 Fixes
- A quest timer that had already ended no longer notifies a second time after the app restarts.

## ⬆️ Updating
- Click the update button in the title bar when it shows up, for the installer or the portable exe. Running games keep running through the update.

## 📥 Downloads
- `Disactivity.Steam_<version>_x64-setup.exe`: installer, recommended
- `Disactivity.Steam_<version>_x64_portable.exe`: runs without installing

Both receive automatic updates. Windows may show a SmartScreen warning because the executables are not signed with a certificate. Click "More info" and then "Run anyway".
