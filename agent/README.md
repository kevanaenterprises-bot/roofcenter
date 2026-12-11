# Computer monitoring agent

The agent runs on each company computer (Windows + macOS) and reports activity,
periodic screenshots, and on-demand live frames to DentCenter. Admins view it in
the console under **Monitoring**.

It is transparent by design: the machine shows a monitoring notice at login (and
macOS shows its own screen-recording indicator), and it does **not** log
keystrokes or capture passwords.

## Server setup (DentCenter)

Set these environment variables on the DentCenter deployment:

- `MON_API_KEY` — a long random shared secret. The agents send it as a header;
  the server rejects any agent data without it. **Required** for monitoring.
- `MON_RETENTION_DAYS` — how long screenshots are kept (default `7`).

## Agent setup (each machine)

Before installing, open the installer and set the two values at the top:

- `SERVER_URL` → your DentCenter URL (e.g. `https://app.thedentcenter...`)
- `API_KEY`   → the same value as the server's `MON_API_KEY`

**Windows** (admin PowerShell): `powershell -ExecutionPolicy Bypass -File install_windows.ps1`

**macOS**: `sudo bash build_mac_app.sh` — this builds a self-contained
`DentCenterMonitor.app`. Then, in **System Settings → Privacy & Security → Screen
Recording**, remove any old DentCenterMonitor entry, make sure the new one is
**ON**, and restart the agent (the script prints the command). Screen Recording
is the one permission macOS will not let an MDM grant silently, so it needs one
manual toggle per Mac. The simpler `install_mac.sh` is kept for reference, but
`build_mac_app.sh` is the reliable one on current macOS.

## Endpoints the agent uses

- `POST /api/monitor/ingest/activity`
- `POST /api/monitor/ingest/screenshot`
- `POST /api/monitor/ingest/liveframe`
- `GET  /api/monitor/agent/poll`
