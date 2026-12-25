@echo off
REM Log odds, streck and coupons before today's V75, GS75, V85 and V86 close,
REM then settle them when ATG publishes the payouts. Double-click at least an
REM hour before the first leg and leave the window open. The computer must stay awake.
REM Results are saved in data\live on this computer only.
cd /d "%~dp0.."
call npx tsx scripts/live-log.ts %*
pause
