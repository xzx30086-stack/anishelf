AniShelf Bundled Portable mpv Directory
=======================================

Place portable Windows x64 mpv binaries (mpv.exe and any accompanying portable_config/) in this folder before running `npm run dist:win` so the NSIS installer and Portable package bundle mpv out of the box.

You can also run `powershell -ExecutionPolicy Bypass -File scripts\stage-portable-mpv.ps1` to stage a local or downloaded portable mpv automatically.

If mpv.exe is not present in this folder, AniShelf automatically falls back to:
1. User-configured custom mpv / mpv.net executable in Settings -> Player
2. System PATH (`mpv.exe` or `mpvnet.exe`)
