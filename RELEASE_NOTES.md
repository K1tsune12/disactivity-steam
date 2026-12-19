### ✨ What's new
- 🔁 **Restart the time**: a new button next to a running game's time starts its quest timer over from zero. The game keeps running and Discord keeps the progress it already counted. Useful when a new quest for the same game shows up.
- ⌨️ **Command-line arguments**: some games are only recognized by Discord with the right command line, like Garry's Mod (`-game garrysmod`), Team Fortress 2, Left 4 Dead 2 and Half-Life 2. They now start with it. The arrow next to Run has a new **Arguments…** item to edit a game's command line or restore Discord's.
- 🖼️ **Icons for every game**: about a quarter of Discord's list comes without an icon, so those games showed a gray placeholder. The app now looks each one up on Discord and saves it.
- 🧩 **Steam library mode, fewer Discord restarts**: a Steam game that ran stays listed until the app closes, so stopping it and starting it again no longer asks for another Discord restart.

### 🐛 Fixes
- Stopping a game no longer shows a wrong "closed outside Disactivity" message now and then.
- One unexpected entry in Discord's games list no longer makes the whole list fail to load.
- The page buttons at the bottom of the list follow the app language.
- Faster and lighter: fewer re-renders, the games list is saved without being copied, sounds free their memory, and the icons of the page on screen load first.
- Security updates for the app's network and TLS libraries (quinn, rustls, h2, serde_json and others).

### ⬆️ Updating from 1.4.0
- Click the update button in the title bar when it shows up, for the installer or the portable exe. Running games keep running through the update.

### 📥 Downloads
- `Disactivity.Steam_<version>_x64-setup.exe`: installer, recommended
- `Disactivity.Steam_<version>_x64_portable.exe`: runs without installing

Both receive automatic updates. Windows may show a SmartScreen warning because the executables are not signed with a certificate. Click "More info" and then "Run anyway".
