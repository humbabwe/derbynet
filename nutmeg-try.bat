@echo off
rem NutmegDerby: double-click to try it out on Windows.
rem Needs PHP: unzip the PHP download into a folder named "php" next to this file.
rem (No parenthesized blocks below: a folder like "derbynet (1)" would break them.)
title NutmegDerby
cd /d "%~dp0"

set "PHPEXE=%~dp0php\php.exe"
if exist "%PHPEXE%" goto run
set "PHPEXE=php"
where php >nul 2>nul
if not errorlevel 1 goto run

echo PHP isn't here yet.
echo.
echo 1. Go to https://windows.php.net/download
echo 2. Under the newest version, find "VS17 x64 Non Thread Safe" and click "Zip".
echo 3. Unzip it into a folder named php inside this folder:
echo      "%~dp0php"
echo    so that php.exe ends up in that php folder.
echo 4. Double-click nutmeg-try.bat again.
echo.
pause
exit /b 1

:run
"%PHPEXE%" "%~dp0nutmeg-try.php" %*
echo.
pause
