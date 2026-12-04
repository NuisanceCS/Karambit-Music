@echo off
rem Song to melody: drag a song (MP3, WAV, M4A, FLAC...) onto this file, or double-click it to pick one.
rem It turns the singing into a melody MIDI for Karambit, plus a listening check, in the "Melodies" folder.
setlocal
title Song to melody
set "TOOLS=%~dp0tools\transcribe"
set "PY=%TOOLS%\.venv\Scripts\python.exe"
if not exist "%PY%" (
  echo The song tools aren't installed on this computer yet.
  echo See tools\transcribe\README.md for the one-time setup, or ask Claude to set them up.
  echo.
  pause
  exit /b 1
)
"%PY%" "%TOOLS%\song_to_melody.py" %*
echo.
pause
