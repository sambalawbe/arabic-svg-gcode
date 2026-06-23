# خطّاط — Arabic → SVG → GCode

> Convert Arabic calligraphy into machine-ready GCode for pen plotters, laser cutters, and CNC machines — entirely in the browser, no server required.

![Arabic GCode App Screenshot](screenshot.png)

## ✨ Features

- **Arabic text input** — right-to-left, full Unicode Arabic support
- **Proper shaping** — uses [opentype.js](https://opentype.js.org/) with GSUB/GPOS tables for correct contextual letter forms (initial / medial / final / isolated)
- **Live SVG preview** — pan with drag, zoom with scroll wheel, gold calligraphy paths on dark canvas
- **Quick phrases** — بسم الله, الله أكبر, سلام, محبة, نور, صبر
- **Plotter mode** — `G0`/`G1` moves with configurable Z-axis pen lift/lower
- **Laser mode** — `M3 S<power>`/`M5` on/off with configurable power
- **Adaptive curve flattening** — de Casteljau subdivision (0.01–2mm tolerance)
- **Download SVG** and **Download GCode** with one click
- **Copy GCode** to clipboard
- **Custom font upload** — load any `.ttf`/`.otf` Arabic font

## 🚀 Getting Started

### Prerequisites

- Python 3 (for the local server) — or any HTTP server

### Run

```bash
git clone https://github.com/YOUR_USERNAME/arabic-svg-gcode.git
cd arabic-svg-gcode
./start.sh
```

Then open **http://localhost:8080** in your browser.

Or manually:

```bash
python3 -m http.server 8080
```

> ⚠️ Must be served over HTTP (not opened as `file://`) so the font can load.

## 🗂️ Project Structure

```
arabic-svg-gcode/
├── index.html          — 3-panel app shell (HTML5)
├── style.css           — Dark-mode, gold-accent design (Vanilla CSS)
├── app.js              — Main controller & pipeline
├── gcode-generator.js  — SVG path commands → GCode (curve flattening)
├── svg-utils.js        — Bounding box & coordinate transform utilities
├── fonts/
│   └── amiri-regular.ttf  — Amiri Traditional Naskh font (SIL OFL)
└── start.sh            — Local HTTP server launcher
```

## ⚙️ Pipeline

```
Arabic Text Input
      ↓
opentype.js — GSUB/GPOS font shaping → correct glyph outlines
      ↓
Bounding box → coordinate transform (scale to mm, flip Y)
      ↓
SVG path preview (inline SVG, pan/zoom)
      ↓
GCode generation:
  M  →  G0 (rapid move) + pen/laser on
  L  →  G1 (feed move)
  C  →  adaptive cubic Bézier subdivision → G1 segments
  Q  →  quadratic → cubic → G1 segments
  Z  →  close + pen/laser off
      ↓
Download .svg / .gcode
```

## 🖊️ GCode Output Format

### Plotter mode
```gcode
G21 ; millimeters
G90 ; absolute positioning
G0 Z5.0 ; pen up
G0 X0 Y0 ; home
G0 X12.345 Y45.678
G1 Z0.0 F1000 ; pen down
G1 X34.567 Y56.789 F1000
...
G0 Z5.0 ; pen up
G0 X0 Y0
M30 ; end
```

### Laser mode
```gcode
G21
G90
M5 ; laser off
G0 X12.345 Y45.678
M3 S500 ; laser on
G1 X34.567 Y56.789 F800
...
M5
G0 X0 Y0
M30
```

## 🔤 Fonts

The default font is **Amiri** (Traditional Naskh), licensed under the [SIL Open Font License 1.1](https://scripts.sil.org/OFL).

You can upload any Arabic `.ttf`/`.otf` font via the **Font** selector in the app.

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| UI | Vanilla HTML5 + CSS3 |
| Font shaping | [opentype.js 1.3.4](https://opentype.js.org/) via CDN |
| Arabic font | [Amiri](https://www.amirifont.org/) (Traditional Naskh) |
| GCode | Adaptive de Casteljau curve flattening |
| Server | Python 3 `http.server` (dev only) |

## 📄 License

MIT © 2026
