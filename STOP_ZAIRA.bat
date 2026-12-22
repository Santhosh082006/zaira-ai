@echo off
title Stop Zaira AI Servers
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0START_ZAIRA.ps1" -Stop
pause
