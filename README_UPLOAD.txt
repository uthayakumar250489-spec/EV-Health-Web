EV HEALTH GUARDIAN — GITHUB PAGES UPGRADE

These files replace the current GitHub Pages website files, NOT your Eclipse project.

WHAT IT DOES:
- Open the same GitHub Pages link: https://uthayakumar250489-spec.github.io/EV-Health_Guardian/
- Full 4-card + 4-chart dashboard, hardware and AI status, fault alert.
- LIVE CLOUD (default): Firebase reading produced by existing Java Dashboard + CloudPublisher. Remote mobile viewers can use this. Weka AI status is real.
- CONNECT ESP32 USB: Direct measurements from actual ESP32 on the computer running desktop Chrome or Edge, after browser COM-port permission. Java dashboard and Arduino Serial Monitor must be CLOSED first, because only one program can own the serial port. This USB mode cannot run your Weka model in the browser; it explicitly shows AI NOT AVAILABLE and does not pretend to be AI.
- No demo/simulated measurements. No remote hardware start/stop.

UPLOAD:
1. Open https://github.com/uthayakumar250489-spec/EV-Health_Guardian
2. On repository Code tab, click Add file > Upload files.
3. Extract EVHealthGuardian_Web_Update.zip on your PC; upload index.html, style.css, app.js and config.js to the REPOSITORY ROOT (not a subfolder).
4. GitHub will ask to replace existing files; confirm replace and Commit changes to main.
5. If GitHub Upload files does not allow replacing, use each file's Edit pencil, paste the contents, then Commit changes. Do NOT delete README.md, firebase/, java/.
6. Open https://uthayakumar250489-spec.github.io/EV-Health_Guardian/ and hard refresh Ctrl+Shift+R.

IMPORTANT:
The web page cannot silently take over a COM port when opened. Chrome/Edge requires clicking Connect ESP32 USB and selecting the serial port. That browser security behavior cannot be bypassed by GitHub Pages.
USB mode only works on the computer with ESP32 physically attached. The cloud mode remains available to any device, but only while Java Dashboard + CloudPublisher are running on the host laptop.

Do not publish sensitive passwords, app passwords, Firebase publisher credentials or the SQLite database.
