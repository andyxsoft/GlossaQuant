on run
    set launcherPath to POSIX path of (path to me)
    set installDirectory to do shell script "/usr/bin/dirname " & quoted form of launcherPath
    set workbenchPath to installDirectory & "/" & workbenchBundleName
    try
        do shell script "/usr/bin/open -n -g -a " & quoted form of workbenchPath & " --args --browser"
    on error
        display alert "无法打开 GlossaQuant" message ("请确认 " & workbenchBundleName & " 与网页启动器放在同一个目录。") as critical
    end try
end run
