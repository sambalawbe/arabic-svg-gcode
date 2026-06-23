/* ════════════════════════════════════════════════════════════
   gcode-generator.js  —  opentype Path → GCode converter
   ════════════════════════════════════════════════════════════ */

'use strict';

/* ─────────────────────────────────────────────
   Curve Flattening  (de Casteljau subdivision)
───────────────────────────────────────────── */

/**
 * Flatten a cubic Bézier into an array of [x,y] points.
 * Uses adaptive subdivision based on deviation tolerance.
 *
 * @param {number[6]} p – [x0,y0, x1,y1, x2,y2, x3,y3]
 * @param {number} tol  – tolerance in font-space units
 * @param {Array}  out  – accumulator (push [x,y] pairs)
 */
function flattenCubic(x0, y0, x1, y1, x2, y2, x3, y3, tol, out) {
  // Squared chord length
  const dx = x3 - x0, dy = y3 - y0;
  const chordSq = dx * dx + dy * dy;

  // Control-point deviation (cross product / chord length)
  // Skip division if chord is near-zero
  if (chordSq < 1e-10) {
    out.push([x3, y3]);
    return;
  }

  // Signed areas (unnormalized distance from chord)
  const cp1 = Math.abs(dy * x1 - dx * y1 + x3 * y0 - y3 * x0);
  const cp2 = Math.abs(dy * x2 - dx * y2 + x3 * y0 - y3 * x0);

  // If sufficiently flat, just emit the endpoint
  if ((cp1 + cp2) * (cp1 + cp2) <= tol * tol * chordSq * 4) {
    out.push([x3, y3]);
    return;
  }

  // Subdivide with de Casteljau at t = 0.5
  const mx01  = (x0 + x1) * 0.5,  my01  = (y0 + y1) * 0.5;
  const mx12  = (x1 + x2) * 0.5,  my12  = (y1 + y2) * 0.5;
  const mx23  = (x2 + x3) * 0.5,  my23  = (y2 + y3) * 0.5;
  const mx012 = (mx01 + mx12) * 0.5, my012 = (my01 + my12) * 0.5;
  const mx123 = (mx12 + mx23) * 0.5, my123 = (my12 + my23) * 0.5;
  const mx    = (mx012 + mx123) * 0.5, my = (my012 + my123) * 0.5;

  flattenCubic(x0, y0, mx01, my01, mx012, my012, mx,  my,  tol, out);
  flattenCubic(mx, my, mx123, my123, mx23, my23,  x3, y3, tol, out);
}

/**
 * Flatten a quadratic Bézier by upgrading it to cubic.
 */
function flattenQuadratic(x0, y0, x1, y1, x2, y2, tol, out) {
  const cx1 = x0 + (2 / 3) * (x1 - x0);
  const cy1 = y0 + (2 / 3) * (y1 - y0);
  const cx2 = x2 + (2 / 3) * (x1 - x2);
  const cy2 = y2 + (2 / 3) * (y1 - y2);
  flattenCubic(x0, y0, cx1, cy1, cx2, cy2, x2, y2, tol, out);
}

/* ─────────────────────────────────────────────
   GCode Syntax Highlight (HTML spans)
───────────────────────────────────────────── */

/**
 * Wrap a GCode line with syntax-highlight spans.
 * Returns an HTML string.
 */
function highlightGCodeLine(line) {
  if (!line.trim()) return '';
  if (line.startsWith(';')) {
    return `<span class="gc-comment">${escHtml(line)}</span>`;
  }

  let html = '';
  // Split on whitespace, colorize each token
  const tokens = line.split(/\s+/);
  tokens.forEach((tok, i) => {
    if (!tok) return;
    const sep = i > 0 ? ' ' : '';
    const upper = tok.toUpperCase();

    if (/^G0\b/.test(upper)) {
      html += sep + `<span class="gc-rapid">${escHtml(tok)}</span>`;
    } else if (/^G1\b/.test(upper)) {
      html += sep + `<span class="gc-cut">${escHtml(tok)}</span>`;
    } else if (/^[GM]\d/.test(upper)) {
      html += sep + `<span class="gc-code">${escHtml(tok)}</span>`;
    } else if (/^[XYZFS]/.test(upper)) {
      html += sep + `<span class="gc-coord">${escHtml(tok)}</span>`;
    } else {
      html += sep + `<span class="gc-misc">${escHtml(tok)}</span>`;
    }
  });

  return html;
}

function escHtml(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

/* ─────────────────────────────────────────────
   Main GCode Generator
───────────────────────────────────────────── */

/**
 * Convert an opentype.js Path object into GCode.
 *
 * @param {object} opentypePath   – opentype path with .commands array
 * @param {object} transform      – {scale, offsetX, offsetY} from buildTransform()
 * @param {object} settings       – machine settings object
 * @returns {{gcode:string, stats:object, highlighted:string}}
 */
function generateGCode(opentypePath, transform, settings) {
  const {
    mode       = 'plotter',   // 'plotter' | 'laser'
    feedRate   = 1000,        // cutting feed mm/min
    rapidRate  = 3000,        // rapid feed mm/min (laser only; plotter uses G0)
    penUpZ     = 5.0,         // Z for pen up (plotter)
    penDownZ   = 0.0,         // Z for pen down (plotter)
    laserPower = 500,         // S value for laser (0–1000)
    tolerance  = 0.1,         // curve flattening tolerance in mm
    flipY      = true,        // flip Y axis
  } = settings;

  // Tolerance in font units (reverse-scale from mm)
  const tolFU = tolerance / transform.scale;

  const lines = [];
  const stats = { gcLines: 0, cutMoves: 0, rapidMoves: 0, totalDistMM: 0, penLifts: 0 };

  // Helper: transform font-unit point → machine mm
  const tx = (x, y) => applyTransform(x, y, transform, flipY);

  // GCode emit helpers
  function emit(s) { lines.push(s); }

  let penDown = false;
  let curX = 0, curY = 0;         // current machine pos (mm)
  let subX = 0, subY = 0;         // subpath start (mm)
  let fontX = 0, fontY = 0;       // current font-unit pos

  function liftPen() {
    if (!penDown) return;
    if (mode === 'plotter') {
      emit(`G0 Z${fmt(penUpZ)} ; pen up`);
    } else {
      emit('M5 ; laser off');
    }
    penDown = false;
    stats.penLifts++;
  }

  function lowerPen() {
    if (penDown) return;
    if (mode === 'plotter') {
      emit(`G1 Z${fmt(penDownZ)} F${feedRate} ; pen down`);
    } else {
      emit(`M3 S${laserPower} ; laser on`);
    }
    penDown = true;
  }

  function moveTo(mx, my) {
    // distance for stats (rapid)
    const d = Math.hypot(mx - curX, my - curY);
    stats.totalDistMM += d;
    stats.rapidMoves++;
    if (mode === 'laser') {
      emit(`G0 X${fmt(mx)} Y${fmt(my)} F${rapidRate}`);
    } else {
      emit(`G0 X${fmt(mx)} Y${fmt(my)}`);
    }
    curX = mx; curY = my;
  }

  function lineTo(mx, my) {
    const d = Math.hypot(mx - curX, my - curY);
    if (d < 0.001) return; // skip zero-length moves
    stats.totalDistMM += d;
    stats.cutMoves++;
    emit(`G1 X${fmt(mx)} Y${fmt(my)} F${feedRate}`);
    curX = mx; curY = my;
  }

  // ── Header ──
  emit('; ─────────────────────────────────────');
  emit('; Arabic → GCode  |  Calligraphy Tool');
  emit(`; Mode: ${mode}  Feed: ${feedRate} mm/min  Tol: ${tolerance} mm`);
  emit('; ─────────────────────────────────────');
  emit('G21 ; millimeters');
  emit('G90 ; absolute positioning');
  if (mode === 'plotter') {
    emit(`G0 Z${fmt(penUpZ)} ; pen up`);
  } else {
    emit('M5 ; laser off');
  }
  emit('G0 X0 Y0 ; home');
  emit('');

  // ── Process path commands ──
  for (const cmd of opentypePath.commands) {
    switch (cmd.type) {
      case 'M': {
        liftPen();
        fontX = cmd.x; fontY = cmd.y;
        const [mx, my] = tx(fontX, fontY);
        moveTo(mx, my);
        lowerPen();
        subX = mx; subY = my;
        break;
      }

      case 'L': {
        fontX = cmd.x; fontY = cmd.y;
        const [mx, my] = tx(fontX, fontY);
        lineTo(mx, my);
        break;
      }

      case 'C': {
        // Flatten cubic Bézier
        const pts = [];
        flattenCubic(
          fontX, fontY,
          cmd.x1, cmd.y1,
          cmd.x2, cmd.y2,
          cmd.x, cmd.y,
          tolFU, pts
        );
        for (const [px, py] of pts) {
          const [mx, my] = tx(px, py);
          lineTo(mx, my);
        }
        fontX = cmd.x; fontY = cmd.y;
        break;
      }

      case 'Q': {
        // Flatten quadratic Bézier
        const pts = [];
        flattenQuadratic(
          fontX, fontY,
          cmd.x1, cmd.y1,
          cmd.x, cmd.y,
          tolFU, pts
        );
        for (const [px, py] of pts) {
          const [mx, my] = tx(px, py);
          lineTo(mx, my);
        }
        fontX = cmd.x; fontY = cmd.y;
        break;
      }

      case 'Z': {
        // Close path: return to subpath start
        lineTo(subX, subY);
        liftPen();
        break;
      }
    }
  }

  // ── Footer ──
  liftPen();
  emit('');
  emit('G0 X0 Y0 ; return home');
  if (mode === 'laser') emit('M5 ; laser off');
  emit('M30 ; end of program');

  const gcode = lines.join('\n');
  stats.gcLines = lines.length;

  // Build syntax-highlighted HTML
  const highlighted = lines.map(l => highlightGCodeLine(l)).join('\n');

  return { gcode, highlighted, stats };
}
