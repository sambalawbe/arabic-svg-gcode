/* ════════════════════════════════════════════════════════════
   app.js  —  Arabic → SVG → GCode  |  Main Controller
   ════════════════════════════════════════════════════════════ */

'use strict';

// ═══════════════════════════════════════════
// STATE
// ═══════════════════════════════════════════
const state = {
  font: null,
  fontReady: false,
  opentypePath: null,
  bounds: null,
  transform: null,
  gcodeResult: null,
  mode: 'plotter',
  zoom: 1,
  panX: 0,
  panY: 0,
  isPanning: false,
  panStart: null,
};

// Font source map (local first, then fallback note)
const FONT_SOURCES = {
  amiri: 'fonts/amiri-regular.ttf',
};

// ═══════════════════════════════════════════
// DOM REFS
// ═══════════════════════════════════════════
const $ = id => document.getElementById(id);

const DOM = {
  arabicText:    $('arabic-text'),
  fontSelect:    $('font-select'),
  fontFile:      $('font-file'),
  fontSize:      $('font-size'),
  sizeVal:       $('size-val'),
  letterSpacing: $('letter-spacing'),
  spacingVal:    $('spacing-val'),
  outWidth:      $('out-width'),
  outHeight:     $('out-height'),
  centerCanvas:  $('center-canvas'),
  flipY:         $('flip-y'),

  previewEmpty:  $('preview-empty'),
  previewEmpty_text: $('preview-empty').querySelector('.preview-empty-text'),
  svgCanvas:     $('svg-canvas'),
  pathGroup:     $('path-group'),
  nodesGroup:    $('nodes-group'),
  canvasRectGrp: $('canvas-rect-group'),
  showCanvasRect:$('show-canvas-rect'),
  showNodes:     $('show-nodes'),

  zoomIn:        $('zoom-in'),
  zoomOut:       $('zoom-out'),
  zoomFit:       $('zoom-fit'),
  zoomLevel:     $('zoom-level'),
  previewContainer: $('preview-container'),

  pfSize:        $('pf-size'),
  pfPaths:       $('pf-paths'),
  pfZoom:        $('pf-zoom'),

  modeButtons:   document.querySelectorAll('.mode-btn'),
  plotterSettings: $('plotter-settings'),
  laserSettings:   $('laser-settings'),

  feedRate:      $('feed-rate'),     feedVal:    $('feed-val'),
  penUpZ:        $('pen-up-z'),      penupVal:   $('penup-val'),
  penDownZ:      $('pen-down-z'),    pendownVal: $('pendown-val'),
  laserFeed:     $('laser-feed'),    laserFeedVal:$('laser-feed-val'),
  rapidFeed:     $('rapid-feed'),    rapidVal:   $('rapid-val'),
  laserPower:    $('laser-power'),   powerVal:   $('power-val'),
  curveTol:      $('curve-tol'),     tolVal:     $('tol-val'),

  statLines:     $('stat-lines'),
  statCuts:      $('stat-cuts'),
  statDist:      $('stat-dist'),
  statTime:      $('stat-time'),

  gcodeViewer:   $('gcode-viewer'),
  btnCopy:       $('btn-copy'),
  btnDlSvg:      $('btn-dl-svg'),
  btnDlGcode:    $('btn-dl-gcode'),

  statusMsg:     $('status-msg'),
  statusRight:   $('status-right'),
  statusDot:     $('status-dot'),
  statusLabel:   $('status-label'),

  phraseBtns:    document.querySelectorAll('.phrase-btn'),
};

// ═══════════════════════════════════════════
// STATUS HELPERS
// ═══════════════════════════════════════════
function setStatus(msg, right = '') {
  DOM.statusMsg.textContent = msg;
  DOM.statusRight.textContent = right;
}

function setFontStatus(state, label) {
  DOM.statusDot.className = `status-dot ${state}`;
  DOM.statusLabel.textContent = label;
}

// ═══════════════════════════════════════════
// FONT LOADING
// ═══════════════════════════════════════════
async function loadFont(url) {
  setFontStatus('loading', 'Loading font…');
  setStatus(`Loading font: ${url}`);
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const buf = await resp.arrayBuffer();
    const font = opentype.parse(buf);
    state.font = font;
    state.fontReady = true;
    setFontStatus('ready', `Font ready — ${font.names.fullName?.en || 'Amiri'}`);
    setStatus('Font loaded. Enter or edit Arabic text to generate paths.');
    DOM.previewEmpty_text.textContent = 'Enter Arabic text on the left →';
    return font;
  } catch (err) {
    console.error('Font load error:', err);
    setFontStatus('error', 'Font load failed');
    setStatus(`⚠ Could not load font: ${err.message}. Run via HTTP server (see README).`);
    DOM.previewEmpty_text.textContent = '⚠ Font failed — run via HTTP server';
    return null;
  }
}

// ═══════════════════════════════════════════
// PIPELINE
// ═══════════════════════════════════════════
let pipelineTimer = null;

function schedulePipeline(delay = 200) {
  clearTimeout(pipelineTimer);
  pipelineTimer = setTimeout(runPipeline, delay);
}

function runPipeline() {
  if (!state.fontReady || !state.font) return;

  const text = DOM.arabicText.value.trim();
  if (!text) {
    DOM.pathGroup.innerHTML = '';
    DOM.nodesGroup.innerHTML = '';
    DOM.canvasRectGrp.innerHTML = '';
    DOM.gcodeViewer.innerHTML = '<div class="gcode-placeholder">Enter Arabic text to generate GCode.</div>';
    updateStats(null);
    DOM.btnDlSvg.disabled = true;
    DOM.btnDlGcode.disabled = true;
    setStatus('No text — enter Arabic characters on the left.');
    return;
  }

  const fontSize   = parseInt(DOM.fontSize.value, 10);
  const spacing    = parseInt(DOM.letterSpacing.value, 10);
  const outW       = parseFloat(DOM.outWidth.value) || 200;
  const outH       = parseFloat(DOM.outHeight.value) || 100;
  const center     = DOM.centerCanvas.checked;
  const flipY      = DOM.flipY.checked;

  try {
    // ── 1. Get opentype path (handles Arabic shaping via font GSUB tables) ──
    // Apply letter spacing by adjusting kerning
    const path = state.font.getPath(text, 0, 0, fontSize, {
      kerning: true,
      letterSpacing: spacing / fontSize,  // fraction of em
    });

    state.opentypePath = path;

    // ── 2. Bounding box ──
    const bounds = getPathBounds(path);
    if (!bounds || bounds.w < 1 || bounds.h < 1) {
      setStatus('No visible glyphs for this text — try a different phrase.');
      return;
    }
    state.bounds = bounds;

    // ── 3. Build coordinate transform ──
    const transform = buildTransform(bounds, outW, outH, center, flipY);
    state.transform = transform;

    // ── 4. Render SVG preview ──
    renderSVGPreview(path, bounds, outW, outH);

    // ── 5. Generate GCode ──
    const settings = getSettings();
    const result = generateGCode(path, transform, settings);
    state.gcodeResult = result;

    // ── 6. Update GCode viewer ──
    renderGCodeViewer(result);

    // ── 7. Update stats ──
    updateStats(result.stats, settings.feedRate);

    // ── 8. Enable downloads ──
    DOM.btnDlSvg.disabled = false;
    DOM.btnDlGcode.disabled = false;

    const pathCount = countSubpaths(path.commands);
    setStatus(
      `${pathCount} contours · ${result.stats.cutMoves} cut moves · ${result.stats.gcLines} GCode lines`,
      `${outW}×${outH} mm`
    );

    // Update preview footer
    DOM.pfSize.textContent = `${outW} × ${outH} mm`;
    DOM.pfPaths.textContent = `${pathCount} contours, ${result.stats.cutMoves} moves`;
    DOM.pfZoom.textContent = `${Math.round(state.zoom * 100)}%`;

  } catch (err) {
    console.error('Pipeline error:', err);
    setStatus(`⚠ Error: ${err.message}`);
  }
}

// ═══════════════════════════════════════════
// SVG PREVIEW RENDERING
// ═══════════════════════════════════════════

/** Map font-unit coords to SVG preview viewport coords */
function fontToView(x, y) {
  return [x, y]; // We use the font coordinate system directly in SVG
}

function renderSVGPreview(path, bounds, outW, outH) {
  const svg = DOM.svgCanvas;
  DOM.previewEmpty.style.display = 'none';
  svg.style.display = 'block';

  // Set up SVG viewBox with padding
  const pad = Math.max(bounds.w, bounds.h) * 0.08;
  const vx = bounds.x - pad;
  const vy = bounds.y - pad;
  const vw = bounds.w + pad * 2;
  const vh = bounds.h + pad * 2;
  svg.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);

  // Apply pan/zoom transform
  applyViewTransform();

  // ── Draw canvas rectangle ──
  DOM.canvasRectGrp.innerHTML = '';
  if (DOM.showCanvasRect.checked) {
    // Represent output canvas in font units
    const cRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    cRect.setAttribute('x', String(bounds.x - (bounds.w * 0.056)));
    cRect.setAttribute('y', String(bounds.y - (bounds.h * 0.056)));
    cRect.setAttribute('width', String(bounds.w * 1.112));
    cRect.setAttribute('height', String(bounds.h * 1.112));
    cRect.setAttribute('class', 'canvas-border');
    DOM.canvasRectGrp.appendChild(cRect);
  }

  // ── Draw the main glyph path ──
  DOM.pathGroup.innerHTML = '';
  const dAttr = path.toSVG(2).match(/d="([^"]+)"/)?.[1] || '';
  if (dAttr) {
    const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pathEl.setAttribute('d', dAttr);
    pathEl.setAttribute('class', 'cut-path');
    DOM.pathGroup.appendChild(pathEl);
  }

  // ── Draw nodes ──
  DOM.nodesGroup.innerHTML = '';
  if (DOM.showNodes.checked) {
    renderNodes(path);
  }

  resetZoom();
}

function renderNodes(path) {
  const ns = 'http://www.w3.org/2000/svg';
  const frag = document.createDocumentFragment();
  let curX = 0, curY = 0;

  for (const cmd of path.commands) {
    switch (cmd.type) {
      case 'M':
      case 'L': {
        const c = document.createElementNS(ns, 'circle');
        c.setAttribute('cx', String(cmd.x));
        c.setAttribute('cy', String(cmd.y));
        c.setAttribute('class', 'node-dot');
        c.setAttribute('r', '2');
        frag.appendChild(c);
        curX = cmd.x; curY = cmd.y;
        break;
      }
      case 'C': {
        // Control point lines
        [[curX, curY, cmd.x1, cmd.y1], [cmd.x, cmd.y, cmd.x2, cmd.y2]].forEach(([ax,ay,bx,by]) => {
          const l = document.createElementNS(ns, 'line');
          l.setAttribute('x1', ax); l.setAttribute('y1', ay);
          l.setAttribute('x2', bx); l.setAttribute('y2', by);
          l.setAttribute('stroke', 'rgba(100,160,255,0.3)');
          l.setAttribute('stroke-width', '0.5');
          frag.appendChild(l);
        });
        [cmd.x1, cmd.y1, cmd.x2, cmd.y2].forEach((v, i, a) => {
          if (i % 2 === 0) {
            const c = document.createElementNS(ns, 'circle');
            c.setAttribute('cx', String(a[i])); c.setAttribute('cy', String(a[i+1]));
            c.setAttribute('r', '1.5');
            c.setAttribute('fill', 'rgba(100,160,255,0.5)');
            frag.appendChild(c);
          }
        });
        curX = cmd.x; curY = cmd.y;
        break;
      }
      case 'Q': {
        curX = cmd.x; curY = cmd.y;
        break;
      }
      case 'Z': break;
    }
  }
  DOM.nodesGroup.appendChild(frag);
}

// ═══════════════════════════════════════════
// PAN / ZOOM
// ═══════════════════════════════════════════
function applyViewTransform() {
  const svg = DOM.svgCanvas;
  // We manipulate the viewBox to implement pan/zoom
  if (!state.bounds) return;

  const bounds = state.bounds;
  const pad = Math.max(bounds.w, bounds.h) * 0.08;
  const baseVx = bounds.x - pad;
  const baseVy = bounds.y - pad;
  const baseVw = bounds.w + pad * 2;
  const baseVh = bounds.h + pad * 2;

  const z = state.zoom;
  const vw2 = baseVw / z;
  const vh2 = baseVh / z;
  const vx2 = baseVx + (baseVw - vw2) / 2 - state.panX / z;
  const vy2 = baseVy + (baseVh - vh2) / 2 - state.panY / z;

  svg.setAttribute('viewBox', `${vx2} ${vy2} ${vw2} ${vh2}`);
  DOM.zoomLevel.textContent = `${Math.round(z * 100)}%`;
  DOM.pfZoom.textContent = `${Math.round(z * 100)}%`;
}

function resetZoom() {
  state.zoom = 1;
  state.panX = 0;
  state.panY = 0;
  applyViewTransform();
}

// Zoom in/out
DOM.zoomIn.addEventListener('click', () => {
  state.zoom = Math.min(state.zoom * 1.3, 20);
  applyViewTransform();
});
DOM.zoomOut.addEventListener('click', () => {
  state.zoom = Math.max(state.zoom / 1.3, 0.1);
  applyViewTransform();
});
DOM.zoomFit.addEventListener('click', resetZoom);

// Mouse wheel zoom
DOM.previewContainer.addEventListener('wheel', (e) => {
  e.preventDefault();
  const delta = e.deltaY > 0 ? 0.85 : 1.18;
  state.zoom = Math.max(0.1, Math.min(20, state.zoom * delta));
  applyViewTransform();
}, { passive: false });

// Pan (drag)
DOM.previewContainer.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  state.isPanning = true;
  state.panStart = { x: e.clientX, y: e.clientY, px: state.panX, py: state.panY };
  DOM.previewContainer.setPointerCapture(e.pointerId);
});
DOM.previewContainer.addEventListener('pointermove', (e) => {
  if (!state.isPanning) return;
  const scaleF = (state.bounds ? (state.bounds.w + state.bounds.h) * 0.04 : 1) / state.zoom;
  state.panX = state.panStart.px + (e.clientX - state.panStart.x) * scaleF;
  state.panY = state.panStart.py + (e.clientY - state.panStart.y) * scaleF;
  applyViewTransform();
});
DOM.previewContainer.addEventListener('pointerup', () => { state.isPanning = false; });

// ═══════════════════════════════════════════
// GCODE VIEWER
// ═══════════════════════════════════════════
function renderGCodeViewer(result) {
  // Limit displayed lines for performance (show first 800 + summary)
  const allLines = result.gcode.split('\n');
  const MAX = 800;
  const displayLines = allLines.length > MAX
    ? [...allLines.slice(0, MAX), `; … (${allLines.length - MAX} more lines — download for full file)`]
    : allLines;

  const highlighted = displayLines
    .map(l => highlightGCodeLine(l))
    .join('\n');

  DOM.gcodeViewer.innerHTML = highlighted;
}

// ═══════════════════════════════════════════
// STATS
// ═══════════════════════════════════════════
function updateStats(stats, feedRate = 1000) {
  if (!stats) {
    DOM.statLines.textContent = '—';
    DOM.statCuts.textContent  = '—';
    DOM.statDist.textContent  = '—';
    DOM.statTime.textContent  = '—';
    return;
  }

  DOM.statLines.textContent = stats.gcLines.toLocaleString();
  DOM.statCuts.textContent  = stats.cutMoves.toLocaleString();
  DOM.statDist.textContent  = Math.round(stats.totalDistMM) + ' mm';

  // Rough time estimate (cutting feed only, ignoring rapid/acceleration)
  const minutes = stats.totalDistMM / feedRate;
  if (minutes < 1) {
    DOM.statTime.textContent = `${Math.round(minutes * 60)}s`;
  } else {
    DOM.statTime.textContent = `${Math.floor(minutes)}m ${Math.round((minutes % 1) * 60)}s`;
  }
}

// ═══════════════════════════════════════════
// SETTINGS READER
// ═══════════════════════════════════════════
function getSettings() {
  return {
    mode:       state.mode,
    feedRate:   parseFloat(DOM.feedRate.value),
    rapidRate:  parseFloat(DOM.rapidFeed.value),
    penUpZ:     parseFloat(DOM.penUpZ.value),
    penDownZ:   parseFloat(DOM.penDownZ.value),
    laserPower: parseInt(DOM.laserPower.value, 10),
    tolerance:  parseFloat(DOM.curveTol.value),
    flipY:      DOM.flipY.checked,
  };
}

// ═══════════════════════════════════════════
// SLIDER BINDINGS (live label + pipeline)
// ═══════════════════════════════════════════
function bindSlider(slider, label, decimals = 0, onUpdate = null) {
  function update() {
    const v = parseFloat(slider.value);
    label.textContent = decimals ? v.toFixed(decimals) : String(v);
    // Update slider gradient fill
    const min = parseFloat(slider.min), max = parseFloat(slider.max);
    const pct = ((v - min) / (max - min)) * 100;
    slider.style.setProperty('--pct', pct + '%');
    if (onUpdate) onUpdate(v);
  }
  slider.addEventListener('input', update);
  update();
}

function bindSettingSlider(slider, label, decimals = 0) {
  bindSlider(slider, label, decimals, () => schedulePipeline(50));
}

bindSlider(DOM.fontSize, DOM.sizeVal, 0, () => schedulePipeline(300));
bindSlider(DOM.letterSpacing, DOM.spacingVal, 0, () => schedulePipeline(300));
bindSettingSlider(DOM.feedRate, DOM.feedVal);
bindSettingSlider(DOM.penUpZ, DOM.penupVal, 1);
bindSettingSlider(DOM.penDownZ, DOM.pendownVal, 1);
bindSettingSlider(DOM.laserFeed, DOM.laserFeedVal);
bindSettingSlider(DOM.rapidFeed, DOM.rapidVal);
bindSettingSlider(DOM.laserPower, DOM.powerVal);
bindSettingSlider(DOM.curveTol, DOM.tolVal, 2);

// ═══════════════════════════════════════════
// EVENT BINDINGS
// ═══════════════════════════════════════════

// Text input (debounced)
DOM.arabicText.addEventListener('input', () => schedulePipeline(250));

// Quick phrases
DOM.phraseBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    DOM.arabicText.value = btn.dataset.text;
    schedulePipeline(100);
  });
});

// Font select
DOM.fontSelect.addEventListener('change', async () => {
  const val = DOM.fontSelect.value;
  if (val === 'custom') {
    DOM.fontFile.click();
    return;
  }
  state.fontReady = false;
  const url = FONT_SOURCES[val];
  if (url) {
    await loadFont(url);
    schedulePipeline(100);
  }
});

// Custom font upload
DOM.fontFile.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    setFontStatus('loading', `Loading ${file.name}…`);
    const buf = await file.arrayBuffer();
    state.font = opentype.parse(buf);
    state.fontReady = true;
    setFontStatus('ready', file.name);
    setStatus(`Custom font loaded: ${file.name}`);
    schedulePipeline(100);
  } catch (err) {
    setFontStatus('error', 'Font parse failed');
    setStatus(`⚠ Could not parse font: ${err.message}`);
  }
});

// Output dimension changes
DOM.outWidth.addEventListener('input', () => schedulePipeline(200));
DOM.outHeight.addEventListener('input', () => schedulePipeline(200));
DOM.centerCanvas.addEventListener('change', () => schedulePipeline(50));
DOM.flipY.addEventListener('change', () => schedulePipeline(50));

// Machine mode tabs
DOM.modeButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    state.mode = btn.dataset.mode;
    DOM.modeButtons.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    DOM.plotterSettings.style.display = state.mode === 'plotter' ? '' : 'none';
    DOM.laserSettings.style.display   = state.mode === 'laser'   ? '' : 'none';
    schedulePipeline(50);
  });
});

// Show canvas rect toggle
DOM.showCanvasRect.addEventListener('change', () => {
  if (state.opentypePath) runPipeline();
});

// Show nodes toggle
DOM.showNodes.addEventListener('change', () => {
  if (!state.opentypePath) return;
  DOM.nodesGroup.innerHTML = '';
  if (DOM.showNodes.checked) renderNodes(state.opentypePath);
});

// ═══════════════════════════════════════════
// DOWNLOADS
// ═══════════════════════════════════════════
function downloadText(content, filename, mime = 'text/plain') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

DOM.btnDlSvg.addEventListener('click', () => {
  if (!state.opentypePath || !state.bounds) return;
  const svgStr = pathToSVGString(state.opentypePath, state.bounds);
  const name = (DOM.arabicText.value.trim().slice(0, 20) || 'arabic') + '.svg';
  downloadText(svgStr, name.replace(/\s+/g, '_'), 'image/svg+xml');
  setStatus('SVG downloaded.');
});

DOM.btnDlGcode.addEventListener('click', () => {
  if (!state.gcodeResult) return;
  const name = (DOM.arabicText.value.trim().slice(0, 20) || 'arabic') + '.gcode';
  downloadText(state.gcodeResult.gcode, name.replace(/\s+/g, '_'));
  setStatus('GCode downloaded.');
});

// ─── Copy to clipboard ───
DOM.btnCopy.addEventListener('click', async () => {
  if (!state.gcodeResult) return;
  try {
    await navigator.clipboard.writeText(state.gcodeResult.gcode);
    DOM.btnCopy.textContent = '✓ Copied!';
    DOM.btnCopy.classList.add('copied');
    setTimeout(() => {
      DOM.btnCopy.textContent = '⎘ Copy';
      DOM.btnCopy.classList.remove('copied');
    }, 2000);
  } catch {
    setStatus('Could not copy — use Download instead.');
  }
});

// ═══════════════════════════════════════════
// BOOT
// ═══════════════════════════════════════════
async function init() {
  setStatus('Initializing…');
  // Init slider gradients
  document.querySelectorAll('.slider').forEach(s => {
    const min = parseFloat(s.min), max = parseFloat(s.max), val = parseFloat(s.value);
    s.style.setProperty('--pct', ((val - min) / (max - min) * 100) + '%');
  });

  // Load default font
  await loadFont(FONT_SOURCES.amiri);

  // Run initial pipeline with default text
  if (state.fontReady) {
    schedulePipeline(300);
  }
}

init();
