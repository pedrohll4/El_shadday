@echo off
chcp 65001 >nul
title Gerar chave do motor
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0motor.ps1" -Acao Chave
echo.
pause
