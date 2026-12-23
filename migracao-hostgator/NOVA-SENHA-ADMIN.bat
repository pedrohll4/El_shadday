@echo off
chcp 65001 >nul
title Nova senha do admin - El Shadday
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0nova_senha_admin.ps1"
echo.
pause
