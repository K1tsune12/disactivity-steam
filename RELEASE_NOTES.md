### 🔒 Security
- Every known vulnerability in the app's libraries is fixed: Tauri moves from 2.9 to 2.13, and the updater, the TLS stack, the interface libraries and the build tools are all up to date.
- Smaller footprint: a library that is no longer maintained (chrono) and a command-line tool the app did not need (shadcn) are gone.

Nothing changes in how you use the app. The first launch downloads the games list again, because the saved copy has a new format.

### ⬆️ Updating
- Click the update button in the title bar when it shows up, for the installer or the portable exe. Running games keep running through the update.
- Coming from 1.4.0? See the [1.5.0 notes](https://github.com/K1tsune12/disactivity-steam/releases/tag/v1.5.0) for the restart button, the command-line arguments and the missing icons.

### 📥 Downloads
- `Disactivity.Steam_<version>_x64-setup.exe`: installer, recommended
- `Disactivity.Steam_<version>_x64_portable.exe`: runs without installing

Both receive automatic updates. Windows may show a SmartScreen warning because the executables are not signed with a certificate. Click "More info" and then "Run anyway".
