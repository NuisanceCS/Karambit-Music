@echo off
rem Song to parts: drag a song (MP3, WAV, M4A, FLAC...) onto this file, or double-click it to pick one.
rem Splits it into vocals, piano, bass, guitar and the rest, finds each one's notes with an AI made for it,
rem and writes "<song> - parts.mid" (plus the vocals) in the "Song parts" folder, to open in Karambit's editor.
rem Needs the one-time setup in docs\better-note-detection.md.
setlocal
title Song to parts
set "TOOLS=%~dp0tools\transcribe"
set "PY=%TOOLS%\.venv\Scripts\python.exe"
if not exist "%PY%" (
  echo The song tools aren't installed on this computer yet.
  echo See docs\better-note-detection.md for the one-time setup.
  echo.
  pause
  exit /b 1
)
where node >nul 2>nul || (
  echo Node.js isn't installed: it's needed for the bass, guitar and other parts.
  echo Get it from https://nodejs.org, then try again.
  echo.
  pause
  exit /b 1
)
rem (the piano model is checked by song_to_parts.py: Transkun, or the older ByteDance one)
"%PY%" "%TOOLS%\song_to_parts.py" %*
echo.
pause
