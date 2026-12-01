### ✨ What's new
- 📴 **Works offline**: when Discord's list can't be downloaded, the app opens with the last saved list and says how old it is. Before, an expired saved list was ignored and the app opened empty.
- 🔔 **Games closed outside the app**: if a fake game is closed in Task Manager or crashes, the app notices within a few seconds, tells you the Discord activity stopped and frees the game.
- ✖️ **Close button on messages**: every message now has an X to close it.

### ⚡ Performance
- Game cards only redraw when something about them changes, so typing in the search and starting or stopping games are lighter.
- Tooltips share one handler instead of creating one each. They now open after a short delay (200 ms) instead of instantly.
- The search index is built once per list instead of on every search.

### 🐛 Fixes
- Reloading the window no longer forgets the running games: they stay marked as running and their timers keep counting. The scheduled close and the quest timer alerts also survive a reload.
- The browser right-click menu (with Reload and other browser options) no longer opens. Text fields still have it for copy and paste.
- Clicking start or stop twice quickly on the same game no longer leaves stray processes or breaks its Steam setup.
- Fake games left running after Disactivity crashed are closed on the next launch, so their files can be cleaned up.
- A stalled connection no longer keeps the app loading forever.
- Changing pages scrolls back to the top of the list again.
- Running games that are not in the current list still show in the running games counter at the top.

### 📥 Downloads
- `Disactivity.Steam_<version>_x64-setup.exe`: installer, recommended (receives automatic updates)
- `Disactivity.Steam_<version>_x64_portable.exe`: runs without installing

Windows may show a SmartScreen warning because the executables are not signed with a certificate. Click "More info" and then "Run anyway".
