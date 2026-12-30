## 1.6.0

### ✨ What's new
- 🐧 **Linux and Steam Deck**: Disactivity Steam now runs on Linux, as an AppImage. It is the same app as on Windows: thousands of games, Steam library games, quest timer, queue, favorites, tray icon, start at sign-in and automatic updates.
- 📺 **Steam's Game Mode**: the interface grows with the screen, so it can be read on a TV.

Nothing changes on Windows in this release.

### 🐧 Good to know on Linux
- The Discord desktop app is needed. Open it before starting a game. Vesktop and the browser version are not supported.
- Steam library games need no Discord restart, and your real Steam library is not touched.
- The games end when the app or Discord closes.
- Tested on a Steam Deck (SteamOS) and on a PlayStation 5 with Linux (Bazzite), both with the Flatpak Discord. Other systems should work, reports are welcome.
- Known issue: with NVIDIA or Intel graphics, the Glass transparency can keep a faint image of the previous screen behind the window. Turning transparency off avoids it.

## ⬆️ Updating
- Click the update button in the title bar when it shows up, for the installer, the portable exe or the AppImage. Running games keep running through the update on Windows. On Linux they start again, with the time they already had.

## 📥 Downloads
- **Windows**: `Disactivity.Steam_<version>_x64-setup.exe`, the installer, recommended
- **Windows**: `Disactivity.Steam_<version>_x64_portable.exe`, runs without installing
- **Linux and Steam Deck**: `Disactivity.Steam_<version>_x86_64.AppImage`. Allow it to run (Properties > Permissions > Executable) and open it. On the Steam Deck, do it in Desktop Mode

All of them receive automatic updates. Windows may show a SmartScreen warning because the executables are not signed with a certificate. Click "More info" and then "Run anyway".
