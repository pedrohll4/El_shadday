@echo off
chcp 65001 >nul
title Voltar motor para o Supabase
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0motor.ps1" -Acao Voltar
echo.
pause
