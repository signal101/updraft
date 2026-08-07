
## Wave 8 — boot watchdog (white-page self-repair)
- Inline guard in index.html: app not mounted in 9s -> unregister SWs + wipe updraft-* caches + ONE reload (sessionStorage counter, no loops); second failure -> honest branded error + Retry. main.tsx sets __udBooted on first frame and clears the counter.
- Probe-verified: healthy load untouched (no reload/overlay); dead-JS load -> exactly one reload -> error overlay; SW unregistered. Suite: full green after /tmp/l2 fixture restore.
- Commit 062829b (app + updraft mirror). Platform version-card registration UNAVAILABLE this session: website_version_manager not invocable post-continuation; fix rides the next successful build_version.
