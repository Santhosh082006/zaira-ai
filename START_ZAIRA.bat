@echo off
title Zaira AI - One-Step Launcher
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0START_ZAIRA.ps1"
echo.
pause
