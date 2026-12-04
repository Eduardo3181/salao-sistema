@echo off
title KBLO360 - sistema de testes
cd /d "%~dp0"
echo.
echo  Ligando o KBLO360 (sistema de testes)...
echo  Quando aparecer "Ready", abra no navegador: http://localhost:3000
echo  Deixe esta janela aberta enquanto usa o sistema. Para desligar, feche a janela.
echo.
call npm.cmd run dev
pause
