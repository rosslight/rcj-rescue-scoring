const logger = require('../config/logger').mainLogger;
const { lineMap } = require('../models/lineMap');
const { normalizeDirection, applyEntryDirection } = require('./lineCourse');

module.exports.initLine = async function (run, rule, scored = false) {
  if (run.started) return null;

  const query = lineMap.findById(run.map);
  query.populate('tiles.tileType', '-__v');

  let map = await query.lean().exec();
  
  if (map) {
    if (rule == '2024E') {
      const snapshot = normalizeDirection(run.lineDirection);
      const roundDirection = normalizeDirection(run.round && run.round.lineDirection);
      const direction = snapshot != 'DEFAULT' ? snapshot : roundDirection;
      run.lineDirection = applyEntryDirection(map, direction);
    }

    let checkPointCount = 0;
    // Init tile data  
    run.tiles = new Array(map.indexCount).fill().map(() => ({
      scoredItems: []
    }));

    function tileSource(m) {
      return `${m.x},${m.y},${m.z}`;
    }

    // The 2024 Entry rules score a whole ramp once, when the robot reaches the
    // horizontal tile after it. Group consecutive passes in the same travel direction
    // so crossing the same ramp in the opposite direction remains a separate attempt.
    const rampExits = new Map();
    if (rule == '2024E') {
      const rampPasses = [];
      const rampIndexes = new Set();
      for (let m of map.tiles) {
        if (!m.items.rampPoints) continue;
        for (let pass = 0; pass < m.index.length; pass++) {
          const index = m.index[pass];
          rampIndexes.add(index);
          rampPasses.push({ tile: m, pass, index });
        }
      }
      rampPasses.sort((a, b) => a.index - b.index);
      let group = [];
      const finishGroup = function () {
        if (!group.length) return;
        const start = group[0];
        const end = group[group.length - 1];
        const exit = end.index + 1;
        if (!rampIndexes.has(exit)) {
          rampExits.set(exit, {
            source: tileSource(start.tile),
            direction: passDirection(end.tile, end.pass)
          });
        }
        group = [];
      };
      for (const rampPass of rampPasses) {
        const previous = group[group.length - 1];
        if (previous && (rampPass.index != previous.index + 1 ||
            passDirection(rampPass.tile, rampPass.pass) != passDirection(previous.tile, previous.pass))) {
          finishGroup();
        }
        group.push(rampPass);
      }
      finishGroup();
    }

    const seenHazards = new Set();
    function passDirection(m, pass) {
      return (m.next_dir && m.next_dir[pass]) || 'DEFAULT';
    }
    function hazardSource(m, item, index) {
      return item == 'ramp' && rampExits.has(index) ? rampExits.get(index).source : tileSource(m);
    }
    function hazardDirection(m, item, pass, index) {
      return item == 'ramp' && rampExits.has(index) ? rampExits.get(index).direction : passDirection(m, pass);
    }
    function hazardKey(m, item, pass, index) {
      return `${hazardSource(m, item, index)}:${item}:${hazardDirection(m, item, pass, index)}`;
    }
    function allowHazard(m, item, pass, index) {
      if (rule != '2024E') return true;
      const key = hazardKey(m, item, pass, index);
      if (seenHazards.has(key)) return false;
      seenHazards.add(key);
      return true;
    }
    function hazardItem(m, item, pass, index, scored, count) {
      const result = { item, scored, count };
      if (rule == '2024E') {
        result.source = hazardSource(m, item, index);
        result.direction = hazardDirection(m, item, pass, index);
      }
      return result;
    }

    for (let m of map.tiles) {
      for (let pass = 0; pass < m.index.length; pass++) {
        const i = m.index[pass];
        // Obstacle
        if (m.items.obstacles > 0 && allowHazard(m, 'obstacle', pass, i)) {
          run.tiles[i].scoredItems.push(
            hazardItem(m, 'obstacle', pass, i, scored, m.items.obstacles)
          )
        }

        // Speedbump
        if (m.items.speedbumps > 0 && allowHazard(m, 'speedbump', pass, i)) {
          run.tiles[i].scoredItems.push(
            hazardItem(m, 'speedbump', pass, i, scored, m.items.speedbumps)
          )
        }

        // Gap
        if (m.tileType.gaps > 0 && allowHazard(m, 'gap', pass, i)) {
          run.tiles[i].scoredItems.push(
            hazardItem(m, 'gap', pass, i, scored, m.tileType.gaps)
          )
        }

        // Intersection (not a scoring element only in the 2026 Entry rules)
        if (m.tileType.intersections > 0 && rule != '2026E' && allowHazard(m, 'intersection', pass, i)) {
          run.tiles[i].scoredItems.push(
            hazardItem(m, 'intersection', pass, i, scored, m.tileType.intersections)
          )
        }

        // Seesaw
        if (m.tileType.seesaw > 0 && allowHazard(m, 'seesaw', pass, i)) {
          run.tiles[i].scoredItems.push(
            hazardItem(m, 'seesaw', pass, i, scored, m.tileType.seesaw)
          )
        }

        // Ramp points (2024 Entry scores on the horizontal tile after the ramp)
        if (((rule == '2024E' && rampExits.has(i)) || (rule != '2024E' && m.items.rampPoints)) &&
            allowHazard(m, 'ramp', pass, i)) {
          run.tiles[i].scoredItems.push(hazardItem(m, 'ramp', pass, i, scored, 1))
        }

        // CheckPoint (the 2024 Entry start tile is already an implicit checkpoint)
        if (m.checkPoint && !(rule == '2024E' && i == 0)) {
          run.tiles[i].scoredItems.push({
            item: "checkpoint",
            scored: scored,
            count: 1
          })
          checkPointCount++;
        }
      }
    }

    // Init LoPs Backet
    run.LoPs = new Array(checkPointCount + 1).fill(0);

    // NL Victim Backet (2024 Entry uses rescue order and multipliers instead)
    if (run.isNL && rule != '2024E') {
      run.nl.liveVictim = new Array(map.victims.live).fill({
        "found": scored,
        "identified": scored
      });
  
      run.nl.deadVictim = new Array(map.victims.dead).fill({
        "found": scored,
        "identified": scored
      });
    } else {
      // WL Victim Backet
      run.rescueOrder = [];
      if (scored) {
        run.rescueOrder = run.rescueOrder.concat(new Array(map.victims.live).fill({
          "victimType": "LIVE",
          "zoneType": "GREEN"
        }))
        run.rescueOrder = run.rescueOrder.concat(new Array(map.victims.dead).fill({
          "victimType": "DEAD",
          "zoneType": "RED"
        }))
      }
    }
    run.map = map;
    return run;
  } else {
    return null;
  }
};
