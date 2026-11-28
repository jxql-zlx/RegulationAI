@echo off
cd /d "%~dp0"
node cli.mjs play --level 5 --seed 2 --profile steady
pause
