on run
    try
        if servicePath is "" then
            set launcherPath to POSIX path of (path to me)
            set installDirectory to do shell script "/usr/bin/dirname " & quoted form of launcherPath
            set workbenchPath to installDirectory & "/" & workbenchBundleName
            do shell script "/usr/bin/open -n -g -a " & quoted form of workbenchPath & " --args --browser"
        else
            set launchCommand to quoted form of servicePath & " --browser"
            if workspacePath is not "" then set launchCommand to launchCommand & " --data-dir " & quoted form of workspacePath
            do shell script "test -x " & quoted form of servicePath & " || exit 1; /usr/bin/nohup " & launchCommand & " </dev/null >/dev/null 2>&1 & pid=$!; sleep 1; if ! kill -0 $pid 2>/dev/null; then wait $pid; fi"
        end if
    on error
        display alert "无法打开 GlossaQuant" message "请确认工作台程序仍在安装位置，并检查默认浏览器设置。" as critical
    end try
end run
