const pathFinder = require('./pathFinder');

// Track adjustments per map object so applying the same direction twice cannot
// decrement the evacuation LoP index twice. Changing direction recomputes the
// path first, including back to DEFAULT.
const appliedDirections = new WeakMap();

function normalizeDirection(direction) {
  const value = String(direction || 'DEFAULT').toUpperCase();
  return value == 'LEFT' || value == 'RIGHT' ? value : 'DEFAULT';
}

/** Apply the announced 2024 Entry direction to a populated, lean line map. */
function applyEntryDirection(map, direction) {
  const normalized = normalizeDirection(direction);
  const previousDirection = appliedDirections.get(map);
  const directionChanged = previousDirection !== undefined && previousDirection != normalized;

  if ((normalized != 'DEFAULT' && previousDirection === undefined) || directionChanged) {
    pathFinder.findPath(map, normalized);
  }

  // The start tile is implicitly a checkpoint in the Entry rules. An explicit
  // editor checkpoint on index 0 must not create a second, zero-length section.
  const explicitStartCheckpoint = map.tiles.some((tile) =>
    tile.checkPoint && Array.isArray(tile.index) && tile.index.includes(0)
  );
  if (explicitStartCheckpoint && (previousDirection === undefined || directionChanged)) {
    map.EvacuationAreaLoPIndex = Math.max(0, (map.EvacuationAreaLoPIndex || 0) - 1);
  }
  appliedDirections.set(map, normalized);
  return normalized;
}

module.exports = { normalizeDirection, applyEntryDirection };
