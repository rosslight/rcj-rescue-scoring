const logger = require('../../config/logger').mainLogger;
const { applyEntryDirection } = require('../lineCourse');

function applyMapDirection(map, rule) {
  if (rule != '2024E' || !map) return map;
  if (map.tiles && !Array.isArray(map.tiles)) {
    map.tiles = Object.entries(map.tiles).map(([key, tile]) => {
      const [x, y, z] = key.split(',').map(Number);
      return { ...tile, x, y, z };
    });
  }
  applyEntryDirection(map, map.lineDirection);
  return map;
}

const ssrModules = {
  '2024E': require('./2024E'),
  '2026': require('./2026'),
  '2027': require('./2027')
};

function getSSR(rule = '2026') {
  if (ssrModules[rule]) {
    return ssrModules[rule];
  }
  logger.warn(`SSR for rule ${rule} not found, falling back to 2026`);
  return ssrModules['2026'];
}

async function drawLineCanvas(map, rule = '2026') {
  return getSSR(rule).drawLineCanvas(applyMapDirection(map, rule));
}

async function drawLinePDF(doc, map, x, y, maxWidth, maxHeight, rule = '2026') {
  return getSSR(rule).drawLinePDF(doc, applyMapDirection(map, rule), x, y, maxWidth, maxHeight);
}

async function generatePNG(map, rule = '2026') {
  return getSSR(rule).generatePNG(applyMapDirection(map, rule));
}

module.exports = {
  drawLineCanvas,
  drawLinePDF,
  generatePNG,
  getSSR
};
