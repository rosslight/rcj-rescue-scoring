// Rescue Line Entry 2024 scoring. Start/checkpoint awards follow the requested flat-5
// clarification; the other values are hand-calculated from local LineEntryRules2024.pdf.
const test = require('node:test');
const assert = require('node:assert');

const line2024E = require('../helper/scoreCalculatorRules/2024E');

const item = (name, scored = true, count = 1) => ({ item: name, scored, count });
const tile = (...scoredItems) => ({ scoredItems });

function baseRun(overrides = {}) {
  return {
    LoPs: [0, 0],
    tiles: [],
    rescueOrder: [],
    exitBonus: false,
    showedUp: false,
    map: { victims: { live: 2, dead: 1 }, EvacuationAreaLoPIndex: 1 },
    nl: { liveVictim: [], deadVictim: [] },
    ...overrides,
  };
}

test('2024E: hazards use the local values and start/checkpoint awards are flat 5', () => {
  const result = line2024E.calculateLineScore(baseRun({
    showedUp: true,
    exitBonus: true, // no goal-exit award exists in these rules
    tiles: [
      tile(),
      tile(item('gap', true, 3)), // 10 per tile
      tile(item('speedbump', true, 2)), // 10 per tile
      tile(item('intersection', true, 2)), // 20
      tile(item('obstacle', true, 2)), // 40
      tile(item('ramp', true, 3)), // 10 for the whole ramp, not per inclined tile
      tile(item('seesaw', true, 2)), // 40
      tile(item('checkpoint')), // flat 5, regardless of the 7 tiles since the start
    ],
    nl: {
      liveVictim: [{ found: true, identified: true }],
      deadVictim: [{ found: true, identified: true }],
    }, // additive 2026E victim awards must not leak into 2024E
  }));
  // hazards 130 + checkpoint 5 + start 5
  assert.strictEqual(result.raw_score, 140);
  assert.strictEqual(result.score, 140);
  assert.strictEqual(result.multiplier, 1);
});

test('2024E: hazards score once per source and intended direction', () => {
  const hazard = (direction) => ({ item: 'gap', scored: true, count: 1, source: '1,0,0', direction });
  const result = line2024E.calculateLineScore(baseRun({
    tiles: [tile(hazard('right')), tile(hazard('right')), tile(hazard('left'))],
  }));
  assert.strictEqual(result.raw_score, 20);
});

test('2024E: legacy hazard items fall back to their map pass direction', () => {
  const result = line2024E.calculateLineScore(baseRun({
    tiles: [tile(item('gap')), tile(item('gap'))],
    map: {
      victims: { live: 2, dead: 1 },
      EvacuationAreaLoPIndex: 1,
      tiles: [{ x: 1, y: 0, z: 0, index: [0, 1], next_dir: ['right', 'right'] }],
    },
  }));
  assert.strictEqual(result.raw_score, 10);
});

test('2024E: a ramp scores once on the horizontal tile after it', () => {
  const completed = line2024E.calculateLineScore(baseRun({
    tiles: [tile(), tile(), tile(item('ramp'))],
  }));
  assert.strictEqual(completed.raw_score, 10);

  const notCompleted = line2024E.calculateLineScore(baseRun({
    tiles: [tile(), tile(), tile(item('ramp', false))],
  }));
  assert.strictEqual(notCompleted.raw_score, 0);

  const separateRamps = line2024E.calculateLineScore(baseRun({
    tiles: [tile(item('ramp')), tile(), tile(item('ramp'))],
  }));
  assert.strictEqual(separateRamps.raw_score, 20);
});

test('2024E: start and reached checkpoints award flat 5 regardless of distance or LoPs', () => {
  const result = line2024E.calculateLineScore(baseRun({
    showedUp: true,
    LoPs: [3, 4, 5],
    tiles: [
      tile(), tile(), tile(item('checkpoint')),
      tile(), tile(), tile(), tile(item('checkpoint')),
      tile(item('checkpoint', false)),
    ],
  }));
  // start 5 + two reached checkpoints 5 + 5; distance, LoPs and the
  // unreached checkpoint do not change the award
  assert.strictEqual(result.raw_score, 15);

  const notStarted = line2024E.calculateLineScore(baseRun({
    LoPs: [0],
    tiles: [],
  }));
  assert.strictEqual(notStarted.raw_score, 0);
});

test('2024E: dead-only rescue earns 1.25 and dead after one live rescue earns 1.4', () => {
  const deadOnly = line2024E.calculateLineScore(baseRun({
    tiles: [tile(item('gap'))],
    rescueOrder: [{ victimType: 'DEAD' }],
  }));
  assert.strictEqual(deadOnly.raw_score, 10);
  assert.strictEqual(deadOnly.multiplier, 1.25);
  assert.strictEqual(deadOnly.score, 13);

  const deadAfterLive = line2024E.calculateLineScore(baseRun({
    tiles: [tile(item('gap'))],
    rescueOrder: [{ victimType: 'LIVE' }, { victimType: 'DEAD' }],
  }));
  assert.strictEqual(deadAfterLive.multiplier, 1.4 ** 2);
  assert.strictEqual(deadAfterLive.score, 20);
});

test('2024E: rescue order matters when the dead victim comes first', () => {
  const result = line2024E.calculateLineScore(baseRun({
    tiles: [tile(item('gap'))],
    rescueOrder: [{ victimType: 'DEAD' }, { victimType: 'LIVE' }],
  }));
  assert.strictEqual(result.multiplier, 1.25 * 1.4);
  assert.strictEqual(result.score, 18); // round(10 * 1.75)
});

test('2024E: evacuation-zone LoPs deduct 0.05 per multiplier with a 1.25 floor', () => {
  const deducted = line2024E.calculateLineScore(baseRun({
    LoPs: [0, 2],
    tiles: [tile(item('gap'))],
    rescueOrder: [{ victimType: 'LIVE' }, { victimType: 'DEAD' }],
  }));
  assert.ok(Math.abs(deducted.multiplier - 1.3 ** 2) < 1e-9);
  assert.strictEqual(deducted.score, 17);

  const floored = line2024E.calculateLineScore(baseRun({
    LoPs: [0, 6],
    tiles: [tile(item('gap'))],
    rescueOrder: [{ victimType: 'LIVE' }, { victimType: 'DEAD' }],
  }));
  assert.strictEqual(floored.multiplier, 1.25 ** 2);
  assert.strictEqual(floored.score, 16);
});

test('2024E: start awards 5, but goal-exit and additive found/identified awards are not inherited', () => {
  const result = line2024E.calculateLineScore(baseRun({
    showedUp: true,
    exitBonus: true,
    nl: {
      liveVictim: [{ found: true, identified: true }],
      deadVictim: [{ found: true, identified: true }],
    },
  }));
  assert.strictEqual(result.raw_score, 5);
  assert.strictEqual(result.score, 5);
  assert.strictEqual(result.multiplier, 1);
});
