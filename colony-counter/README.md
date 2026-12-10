# Colony Counter

A tablet web app (installable PWA) that counts bacterial colonies on a petri-dish photo,
lets you mark fractions of the plate for sub-counts, and exports results as CSV.
No server-side processing: everything runs on the tablet and works offline once installed.

## Features
- **Take a photo in the app** (opens the tablet's rear camera) or **choose an existing photo**.
- **Automatic plate detection + colony counting**: local background correction,
  automatic light/dark colony detection, and splitting of touching colonies (at narrow
  necks or brightness seams between them). Writing on the plate is ignored automatically
  in most cases: ink is left out of the background estimate, and stroke-shaped or
  ink-enclosed spots are rejected.
- **Exclude**: draw around writing, labels, scratches or bubbles and that area is ignored.
  Tap an excluded area (in Exclude mode) to bring it back.
- **Manual correction**: in *Add / remove* mode, tap a marker to remove it, or tap the agar to add a missed colony. *Undo* is available.
- **Plate edge**: drag the yellow circle to move it, or drag its edge or handle to resize it.
- **Fractions**: draw freehand loops or circles around parts of the plate. Each fraction shows
  its count, its % of the plate area, and an estimated whole-plate count.
- **Naming**: plate name, fraction names, optional dilution factor and plated volume (for CFU/mL), and notes.
- **Export**: CSV for the current plate, or for several saved plates at once (from the home screen).
  You can also save a JPEG of the plate with the markers drawn on it.
- **Saved plates** are stored on the tablet (IndexedDB), so you can reopen and edit them later.

### CSV columns
`Plate name, Date, Type (Whole plate / Fraction), Area name, Colonies counted, Area (% of plate),
Estimated whole-plate colonies, Dilution factor, Volume plated (mL), CFU per mL, Notes`

CFU/mL = estimated whole-plate colonies × dilution factor ÷ volume plated. It is only filled in when both values are given.

## Getting it onto a tablet
The camera, the offline mode and "install" need the app to be served over **HTTPS**.
Upload the folder's files (`index.html, styles.css, app.js, counter.js, sw.js, manifest.webmanifest, icon.svg`) to any static host, for example:
- **GitHub Pages**: push to a repo, then Settings → Pages.
- **Netlify Drop**: drag the folder onto app.netlify.com/drop.
- Your institution's web server.

Then open the URL on the tablet and install it:
- iPad (Safari): Share → *Add to Home Screen*.
- Android (Chrome): menu → *Install app*.

### Run locally on a computer
```powershell
python -m http.server 8765
```
Then open http://localhost:8765.

## Photo tips for accurate counts
- Shoot straight down, with the dish filling most of the frame.
- Use a dark, matte background and diffuse light. Avoid glare and reflections. Take the lid off if you can.
- If writing is still counted (e.g. black marker on plates with dark colonies), use **Exclude**.
- If colonies are missed, raise **Sensitivity** or lower **Smallest colony** (Detection settings).
  If dust or noise is counted, do the opposite. Colonies you add or remove by hand are kept when you recount.
- Very dense, confluent plates (hundreds of merged colonies) can't be counted reliably by any image method.
  Count a fraction instead and use the whole-plate estimate.

## Files
| File | Purpose |
|---|---|
| `index.html` / `styles.css` | UI layout (landscape: side panel; portrait: panel below) |
| `app.js` | Camera/gallery input, touch gestures (pinch zoom, pan, drawing), fractions, saving, CSV |
| `counter.js` | Image analysis: plate detection and colony detection/splitting (no dependencies) |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Offline support and home-screen install |
| `tests/test.html` | Accuracy tests on synthetic plates with known colony positions (open via the local server) |

After changing any file, bump `VERSION` in `sw.js` so installed copies update.
