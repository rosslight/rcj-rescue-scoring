const logger = require('../../config/logger').mainLogger;

/**
 *
 * @param run Must be populated with map and tiletypes!
 * @returns {number}
 */
module.exports.calculateLineScore = function (run) {
  try {
    let score = 0;
    let multiplier = 1.0;
    let lastCheckPointTile = 0;
    let checkPointCount = 0;
    const seenHazards = new Set();
    const hazardTypes = new Set(['gap', 'speedbump', 'intersection', 'obstacle', 'ramp', 'seesaw']);

    for (let i = 0; i < run.tiles.length; i++) {
      const tile = run.tiles[i];
      for (let j = 0; j < tile.scoredItems.length; j++) {
        const scoredItem = tile.scoredItems[j];
        if (hazardTypes.has(scoredItem.item)) {
          let source = scoredItem.source;
          let direction = scoredItem.direction;
          // Also protect older runs whose items did not yet carry this metadata.
          if (!source && run.map && Array.isArray(run.map.tiles)) {
            const mapTile = run.map.tiles.find((m) => Array.isArray(m.index) && m.index.includes(i));
            if (mapTile) {
              const pass = mapTile.index.indexOf(i);
              source = `${mapTile.x},${mapTile.y},${mapTile.z}`;
              direction = (mapTile.next_dir && mapTile.next_dir[pass]) || 'DEFAULT';
            }
          }
          if (source) {
            const key = `${source}:${scoredItem.item}:${direction || 'DEFAULT'}`;
            if (seenHazards.has(key)) continue;
            seenHazards.add(key);
          }
        }
        switch (scoredItem.item) {
          case 'checkpoint':
            const tileCount = i - lastCheckPointTile;
            score +=
              Math.max(tileCount * (5 - 2 * run.LoPs[checkPointCount]), 0) *
              scoredItem.scored;
            lastCheckPointTile = i;
            checkPointCount++;
            break;
          case 'gap':
            // One award per tile, regardless of the number of gaps
            score += 10 * scoredItem.scored;
            break;
          case 'intersection':
            score += 10 * scoredItem.scored * scoredItem.count;
            break;
          case 'obstacle':
            score += 20 * scoredItem.scored * scoredItem.count;
            break;
          case 'speedbump':
            // One award per tile, regardless of the number of speed bumps
            score += 10 * scoredItem.scored;
            break;
          case 'ramp':
            // Initialization places one item on the horizontal tile after each ramp.
            score += 10 * scoredItem.scored;
            break;
          case 'seesaw':
            score += 20 * scoredItem.scored * scoredItem.count;
            break;
        }
      }
    }

    const evacuationLoPs = run.LoPs[run.map.EvacuationAreaLoPIndex] || 0;
    let liveCount = 0;
    for (const victim of run.rescueOrder || []) {
      let baseMultiplier;
      if (victim.victimType == 'LIVE') {
        baseMultiplier = 1.4;
        liveCount++;
      } else if (victim.victimType == 'DEAD') {
        // A dead victim matches a live victim's multiplier after at least one live rescue;
        // on its own it earns the minimum multiplier.
        baseMultiplier = liveCount > 0 ? 1.4 : 1.25;
      } else {
        continue;
      }
      multiplier *= Math.max(baseMultiplier - 0.05 * evacuationLoPs, 1.25);
    }

    return {
      raw_score: score,
      score: Math.round(score * multiplier),
      multiplier: multiplier,
    };
  } catch (e) {
    console.log(e);
  }
};

/**
 *
 * @param run Must be populated with map!
 * @returns {number}
 */

module.exports.calculateMazeScore = function (run) {
  let score = 0;

  const mapTiles = [];
  for (let i = 0; i < run.map.cells.length; i++) {
    const cell = run.map.cells[i];
    if (cell.isTile) {
      mapTiles[`${cell.x},${cell.y},${cell.z}`] = cell;
    }
  }

  let victims = {};

  for (let i = 0; i < run.tiles.length; i++) {
    const tile = run.tiles[i];
    const coord = `${tile.x},${tile.y},${tile.z}`;

    if (tile.scoredItems.speedbump && mapTiles[coord].tile.speedbump) {
      score += 5;
    }
    if (tile.scoredItems.checkpoint && mapTiles[coord].tile.checkpoint) {
      score += 10;
    }

    if (mapTiles[coord].tile.victims.floor != 'None') {
      if (tile.scoredItems.victims.floor) {
        score += mapTiles[coord].isLinear ? 15 : 30;

        if (tile.scoredItems.rescueKits.floor > 0) {
          score += 10;
          addVictimCount(victims, mapTiles[coord].tile.victims.floor);
        } else {
          addVictimCount(victims, "Unknown");
        }
      }
    }
  }

  let totalVictimCount = sum(Object.values(victims));

  score += Math.max((totalVictimCount * 10)  - (run.LoPs * 5), 0);

  if (run.exitBonus) {
    score += totalVictimCount * 10;
  }

  score -= Math.min(run.misidentification*5,score);

  return {
    score: score,
    victims: convert(victims)
  }
};

function addVictimCount(obj, type) {
  if (obj[type] == null) obj[type] = 0;
  obj[type] ++;
}

function sum(array) {
  if (array.length == 0) return 0;
  return array.reduce(function(a,b){
    return a + b;
  });
}

function convert(obj) {
  return Object.entries(obj).map(o => {
    return {
      'type': o[0],
      'count': o[1]
    }
  })
}