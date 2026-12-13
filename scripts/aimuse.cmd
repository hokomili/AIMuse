@echo off
setlocal
rem Development launcher only. Use AIMUSE_NODE to select Node 24 outside PATH.
if not defined AIMUSE_NODE set "AIMUSE_NODE=node.exe"
"%AIMUSE_NODE%" "%~dp0aimuse.mjs" %*
exit /b %ERRORLEVEL%
