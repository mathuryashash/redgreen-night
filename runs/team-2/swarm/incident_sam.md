# Incident note (Sam, simulated on-call)

What happened: The RedGreen process was stopped on purpose during the team night to check that it survives a restart while people keep working.

What I did: I read the pid from the run lock (pid 14224), stopped the process tree at 2026-12-22T09:01:55.556Z, waited 60 seconds, then started the same run id again with the normal launch script at 2026-12-22T09:02:55.862Z. The new process pid was 18060.

What I saw: RedGreen logged run_resumed at 2026-12-22T09:03:34.679Z after 159 seconds of downtime.
