@echo off
chcp 65001 >nul
title Atualizar motor do WhatsApp
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0motor.ps1" -Acao Atualizar
echo.
pause
