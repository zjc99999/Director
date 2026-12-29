@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
title Director Web GUI 服务管理

rem ============================================================================
rem  导演大师 Web Studio 服务启停脚本
rem  用法:
rem    director-service.bat start     启动服务（后台运行）
rem    director-service.bat stop      停止服务
rem    director-service.bat restart   重启服务
rem    director-service.bat status    查看运行状态
rem    director-service.bat           显示交互菜单
rem
rem  可通过环境变量覆盖默认配置:
rem    DIRECTOR_WEB_PORT   默认 3000
rem    DIRECTOR_BIND       默认 127.0.0.1
rem    DIRECTOR_WORKSPACE  默认 D:\Projects\Director\director
rem ============================================================================

set "ROOT=%~dp0"
set "APP_DIR=%ROOT%web-director"
set "ENTRY=%APP_DIR%\server\src\index.js"
if "%DIRECTOR_WEB_PORT%"=="" set "DIRECTOR_WEB_PORT=3000"
if "%DIRECTOR_BIND%"=="" set "DIRECTOR_BIND=127.0.0.1"
set "PORT=%DIRECTOR_WEB_PORT%"
set "HOST=%DIRECTOR_BIND%"
set "PID_FILE=%APP_DIR%\.service-%PORT%.pid"
set "LOG_FILE=%APP_DIR%\service-%PORT%.log"
set "ERR_FILE=%APP_DIR%\service-%PORT%.err.log"

rem PowerShell 条件：只匹配本项目入口，避免误杀同端口其他程序
set "PS_MATCH=server[\\/]src[\\/]index\.js"

if "%~1"=="" goto MENU
if /i "%~1"=="start"   goto DO_START
if /i "%~1"=="stop"    goto DO_STOP
if /i "%~1"=="restart" goto DO_RESTART
if /i "%~1"=="status"  goto DO_STATUS
if /i "%~1"=="-h"      goto USAGE
if /i "%~1"=="--help"  goto USAGE
if /i "%~1"=="/?"      goto USAGE

echo [错误] 未知参数: %~1
goto USAGE

:USAGE
echo.
echo 用法: director-service.bat [start^|stop^|restart^|status]
echo   start    后台启动服务，输出日志到 web-director\service-%PORT%.log
echo   stop     停止服务（按端口与进程命令行精确匹配）
echo   restart  先停止再启动
echo   status   查看服务状态与访问地址
exit /b 1

rem ----------------------------------------------------------------------------
rem 查找可用的 node.exe（>= 22.5）：先搜 fnm/nvm/常见安装目录，再回退到 PATH
rem 解决从资源管理器双击时 PATH 未加载 fnm 版本目录的问题
rem ----------------------------------------------------------------------------
:FIND_NODE
set "NODE_EXE="
set "NODE_MAJ="
set "NODE_MIN="
set "NODE_ROOTS="
if defined FNM_DIR set "NODE_ROOTS=!NODE_ROOTS! "%FNM_DIR%\node-versions""
set "NODE_ROOTS=!NODE_ROOTS! "%LOCALAPPDATA%\fnm\node-versions""
set "NODE_ROOTS=!NODE_ROOTS! "D:\PortableDevTools\node\fnm_data\node-versions""
set "NODE_ROOTS=!NODE_ROOTS! "%APPDATA%\nvm""
for %%r in (!NODE_ROOTS!) do (
    for /d %%v in ("%%~r\*") do (
        call :CHECK_NODE "%%~v\installation\node.exe"
        if defined NODE_EXE goto FIND_NODE_DONE
        call :CHECK_NODE "%%~v\node.exe"
        if defined NODE_EXE goto FIND_NODE_DONE
    )
)
call :CHECK_NODE "%ProgramFiles%\nodejs\node.exe"
if defined NODE_EXE goto FIND_NODE_DONE
call :CHECK_NODE "%ProgramFiles(x86)%\nodejs\node.exe"
if defined NODE_EXE goto FIND_NODE_DONE
for /f "delims=" %%n in ('where node 2^>nul') do (
    call :CHECK_NODE "%%~n"
    if defined NODE_EXE goto FIND_NODE_DONE
)
:FIND_NODE_DONE
exit /b

:CHECK_NODE
if defined NODE_EXE exit /b 0
if not exist "%~1" exit /b 0
set "NODE_MAJ="
set "NODE_MIN=0"
for /f "tokens=1 delims=v " %%v in ('"%~1" -v 2^>nul') do (
    for /f "tokens=1,2 delims=." %%a in ("%%v") do (
        set "NODE_MAJ=%%a"
        set "NODE_MIN=%%b"
    )
)
if not defined NODE_MAJ exit /b 0
set /a "NODE_NUM=NODE_MAJ*1000+NODE_MIN"
if %NODE_NUM% GEQ 22005 set "NODE_EXE=%~1"
exit /b 0

rem ----------------------------------------------------------------------------
rem 查找监听 %PORT% 且属于本项目的进程 PID，结果写入 SVC_PIDS
rem ----------------------------------------------------------------------------
:FIND_PIDS
set "SVC_PIDS="
for /f %%p in ('powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Get-NetTCPConnection -LocalPort $env:PORT -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $c = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess) -ErrorAction SilentlyContinue; if ($c -and $c.CommandLine -match '%PS_MATCH%') { Write-Output $c.ProcessId } }"') do (
    set "SVC_PIDS=!SVC_PIDS! %%p"
)
exit /b

rem ----------------------------------------------------------------------------
rem 启动
rem ----------------------------------------------------------------------------
:DO_START
if not exist "%ENTRY%" (
    echo [错误] 找不到服务入口: %ENTRY%
    exit /b 1
)
call :FIND_NODE
if not defined NODE_EXE (
    echo [错误] 未找到 Node.js ^>= 22.5，请安装 Node.js 或将其加入 PATH
    exit /b 1
)
call :FIND_PIDS
if defined SVC_PIDS (
    echo [信息] 服务已在运行（PID:%SVC_PIDS%）：http://%HOST%:%PORT%
    exit /b 0
)
echo [启动] Director Web GUI → http://%HOST%:%PORT%
echo [Node] %NODE_EXE%
echo [工作目录] %APP_DIR%
echo [日志文件] %LOG_FILE%
rem 注意：不要在此处用 for /f 捕获 Start-Process 的输出，否则子进程会继承管道句柄导致脚本挂起
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$p = Start-Process -FilePath $env:NODE_EXE -ArgumentList @('"' + $env:ENTRY + '"') -WorkingDirectory $env:APP_DIR -RedirectStandardOutput $env:LOG_FILE -RedirectStandardError $env:ERR_FILE -WindowStyle Hidden -PassThru; Set-Content -LiteralPath $env:PID_FILE -Value $p.Id -NoNewline" >nul 2>&1
set "NEW_PID="
if exist "%PID_FILE%" set /p "NEW_PID=" < "%PID_FILE%"
if not defined NEW_PID (
    echo [错误] 启动失败，请查看 %ERR_FILE%
    exit /b 1
)
set "READY="
for /l %%i in (1,1,20) do (
    call :FIND_PIDS
    if defined SVC_PIDS (
        set "READY=1"
        goto START_OK
    )
    ping -n 2 127.0.0.1 >nul 2>&1
)
:START_OK
if defined READY (
    echo [成功] 服务已启动（PID:%NEW_PID%）→ http://%HOST%:%PORT%
    exit /b 0
)
echo [警告] 进程 %NEW_PID% 已创建，但端口 %PORT% 未就绪；请查看日志:
echo        %LOG_FILE%
echo        %ERR_FILE%
exit /b 1

rem ----------------------------------------------------------------------------
rem 停止
rem ----------------------------------------------------------------------------
:DO_STOP
call :FIND_PIDS
if not defined SVC_PIDS (
    echo [信息] 服务未运行（端口 %PORT% 上无本项目进程）
    if exist "%PID_FILE%" del /q "%PID_FILE%" >nul 2>nul
    exit /b 0
)
echo [停止] 结束进程 PID:%SVC_PIDS%
for %%p in (%SVC_PIDS%) do (
    powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Stop-Process -Id %%p -Force -ErrorAction SilentlyContinue"
)
set "STOPPED="
for /l %%i in (1,1,10) do (
    call :FIND_PIDS
    if not defined SVC_PIDS (
        set "STOPPED=1"
        goto STOP_OK
    )
    ping -n 2 127.0.0.1 >nul 2>&1
)
:STOP_OK
if exist "%PID_FILE%" del /q "%PID_FILE%" >nul 2>nul
if defined STOPPED (
    echo [成功] 服务已停止
    exit /b 0
)
echo [错误] 服务进程仍未退出（PID:%SVC_PIDS%），请手动检查
exit /b 1

:DO_RESTART
call :DO_STOP
if errorlevel 1 exit /b 1
call :DO_START
exit /b %errorlevel%

:DO_STATUS
call :FIND_PIDS
if defined SVC_PIDS (
    echo [状态] 运行中  PID:%SVC_PIDS%
    echo [地址] http://%HOST%:%PORT%
    echo [日志] %LOG_FILE%
    exit /b 0
)
echo [状态] 未运行（端口 %PORT%）
exit /b 1

rem ----------------------------------------------------------------------------
rem 交互菜单
rem ----------------------------------------------------------------------------
:MENU
echo.
echo ===== 导演大师 Web Studio 服务管理 =====
echo   当前端口: %HOST%:%PORT%
echo   [1] 启动服务
echo   [2] 停止服务
echo   [3] 重启服务
echo   [4] 查看状态
echo   [0] 退出
echo.
set "CHOICE="
set /p "CHOICE=请选择 [0-4]: "
if "%CHOICE%"=="1" call :DO_START  & goto MENU_AFTER
if "%CHOICE%"=="2" call :DO_STOP   & goto MENU_AFTER
if "%CHOICE%"=="3" call :DO_RESTART & goto MENU_AFTER
if "%CHOICE%"=="4" call :DO_STATUS & goto MENU_AFTER
if "%CHOICE%"=="0" exit /b 0
echo [错误] 无效选择
goto MENU

:MENU_AFTER
echo.
pause
goto MENU
