/* ════════════════════════════════════════════════════════════
   svg-utils.js  —  SVG path utilities & bounding box helpers
   ════════════════════════════════════════════════════════════ */

'use strict';

/**
 * Get the tight bounding box of an opentype.js Path object.
 * Returns null if the path has no commands.
 */
function getPathBounds(opentypePath) {
  const bb = opentypePath.getBoundingBox();
  if (!isFinite(bb.x1)) return null;
  return {
    x: bb.x1,
    y: bb.y1,
    w: bb.x2 - bb.x1,
    h: bb.y2 - bb.y1,
    x2: bb.x2,
    y2: bb.y2,
  };
}

/**
 * Build a coordinate transform that maps SVG (font) space into
 * GCode machine space (mm), centering the text on the canvas.
 *
 * SVG convention: Y increases downward.
 * GCode convention (flipY=true): Y increases upward.
 *
 * @param {object} bounds   – bounding box from getPathBounds()
 * @param {number} outW     – target canvas width in mm
 * @param {number} outH     – target canvas height in mm
 * @param {boolean} center  – center text on canvas
 * @param {boolean} flipY   – flip Y axis
 * @returns {{scale, offsetX, offsetY}}
 */
function buildTransform(bounds, outW, outH, center, flipY) {
  if (!bounds) return { scale: 1, offsetX: 0, offsetY: 0 };

  const scaleX = outW / bounds.w;
  const scaleY = outH / bounds.h;
  // Uniform scale — fit while preserving aspect ratio
  const scale = Math.min(scaleX, scaleY) * 0.90; // 5% margin each side

  const scaledW = bounds.w * scale;
  const scaledH = bounds.h * scale;

  let offsetX = 0;
  let offsetY = 0;

  if (center) {
    offsetX = (outW - scaledW) / 2 - bounds.x * scale;
    if (flipY) {
      // When flipping Y: gcode_y = -svg_y * scale + offsetY
      // We want the scaled text center at outH/2
      // Center in flipped space: offsetY = outH/2 + scaledH/2 + bounds.y*scale
      offsetY = outH / 2 + scaledH / 2 + bounds.y * scale;
    } else {
      offsetY = (outH - scaledH) / 2 - bounds.y * scale;
    }
  } else {
    offsetX = -bounds.x * scale;
    if (flipY) {
      offsetY = scaledH + bounds.y * scale;
    } else {
      offsetY = -bounds.y * scale;
    }
  }

  return { scale, offsetX, offsetY };
}

/**
 * Apply transform to a point from font space → GCode mm space.
 */
function applyTransform(x, y, transform, flipY) {
  const { scale, offsetX, offsetY } = transform;
  const gx = x * scale + offsetX;
  const gy = flipY ? (-y * scale + offsetY) : (y * scale + offsetY);
  return [gx, gy];
}

/**
 * Generate a standalone SVG string for download from an opentype path.
 * Includes proper viewBox, RTL title, and styling.
 *
 * @param {object} opentypePath  – opentype.js Path object
 * @param {object} bounds        – bounding box
 * @param {number} margin        – margin in font units
 * @returns {string} SVG XML string
 */
function pathToSVGString(opentypePath, bounds, margin = 20) {
  if (!bounds) return '';

  const vx = bounds.x - margin;
  const vy = bounds.y - margin;
  const vw = bounds.w + margin * 2;
  const vh = bounds.h + margin * 2;
  const dAttr = opentypePath.toSVG(2).match(/d="([^"]+)"/)?.[1] || '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     viewBox="${vx.toFixed(2)} ${vy.toFixed(2)} ${vw.toFixed(2)} ${vh.toFixed(2)}"
     width="${vw.toFixed(2)}" height="${vh.toFixed(2)}">
  <title>Arabic Calligraphy</title>
  <path d="${dAttr}" fill="#1a1a1a" stroke="none"/>
</svg>`;
}

/**
 * Count subpaths (contours) in a path command array.
 */
function countSubpaths(commands) {
  return commands.filter(c => c.type === 'M').length;
}

/**
 * Format a number to N decimal places, stripping trailing zeros.
 */
function fmt(n, decimals = 3) {
  return parseFloat(n.toFixed(decimals)).toString();
}
