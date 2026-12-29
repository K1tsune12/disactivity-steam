#!/bin/bash
# Opens the AppImage on an Arch system with GTK but no WebKitGTK, like SteamOS (which is
# based on Arch), and saves a screenshot. Runs inside an archlinux container.
# Usage: steamos.sh <AppImage> <output folder>
set -e
pacman -Syu --noconfirm --needed gtk3 mesa xorg-server-xvfb xorg-xwininfo imagemagick dbus noto-fonts >/dev/null 2>&1
if pacman -Q webkit2gtk-4.1 2>/dev/null; then echo "FAIL webkit2gtk is installed, the test proves nothing"; exit 1; fi
mkdir -p "$2"
useradd -m deck
cp "$1" /home/deck/app.AppImage
chown deck /home/deck/app.AppImage
chmod +x /home/deck/app.AppImage
Xvfb :7 -screen 0 1280x800x24 >/dev/null 2>&1 &
sleep 1
runuser -u deck -- env DISPLAY=:7 HOME=/home/deck APPIMAGE_EXTRACT_AND_RUN=1 \
    dbus-run-session /home/deck/app.AppImage >"$2/steamos.log" 2>&1 &
sleep 25
tail -20 "$2/steamos.log"
import -display :7 -window root "$2/steamos.png"
xwininfo -display :7 -root -tree | grep "Disactivity Steam" && echo "ok   the window opens"
colors=$(identify -format "%k" "$2/steamos.png")
echo "colors on screen: $colors"
[ "$colors" -gt 200 ] && echo "ok   the window has content"
