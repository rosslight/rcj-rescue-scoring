// Rescue Line 2027 scoring, hand-calculated from RCJRescueLine2027-final.pdf.
const test = require('node:test');
const assert = require('node:assert');

const line2027 = require('../helper/scoreCalculatorRules/2027');

const item = (name, scored = true, count = 1) => ({ item: name, scored, count });
const tile = (...scoredItems) => ({ scoredItems });

function baseRun(overrides = {}) {
  return {
    LoPs: [0, 0, 0],
    tiles: [],
    rescueOrder: [],
    exitBonus: false,
    evacuationZoneExit: false,
    showedUp: false,
    map: { victims: { live: 2, dead: 1 }, EvacuationAreaLoPIndex: 1 },
    ...overrides,
  };
}

test('2027: hazard values are unchanged and ramp points are per ramp tile', () => {
  const result = line2027.calculateLineScore(baseRun({
    tiles: [
      tile(item('gap', true, 3)), // 10 per tile, not per gap
      tile(item('speedbump', true, 2)), // 10 per tile, not per bump
      tile(item('intersection', true, 2)), // 20
      tile(item('obstacle', true, 2)), // 40
      tile(item('ramp', true, 2)), // 20: two ramp tiles
      tile(item('seesaw', true, 2)), // 40
    ],
  }));
  // 10 + 10 + 20 + 40 + 20 + 40, plus the retained 2026 start award
  assert.strictEqual(result.raw_score, 145);
  assert.strictEqual(result.score, 145);
});

test('2027: evacuation-zone exit is 30 points and is multiplied with the line score', () => {
  const result = line2027.calculateLineScore(baseRun({
    showedUp: true,
    evacuationZoneExit: true,
    tiles: [tile(item('gap'))],
    rescueOrder: [{ victimType: 'LIVE', zoneType: 'GREEN' }],
  }));
  // raw: 10 hazard + 30 evacuation-zone exit + 5 start = 45; multiplier: 1.4
  assert.strictEqual(result.raw_score, 45);
  assert.strictEqual(result.multiplier, 1.4);
  assert.strictEqual(result.score, 63);
});

test('2027: goal exit bonus has a 10-point minimum', () => {
  const result = line2027.calculateLineScore(baseRun({
    LoPs: [20, 0, 0],
    exitBonus: true,
    tiles: [tile()],
  }));
  // MAX(10, 60 - 20*5) = 10, plus the retained 5-point start award
  assert.strictEqual(result.raw_score, 15);
  assert.strictEqual(result.score, 15);
});

test('2027: evacuation-zone exit and goal exit are independent', () => {
  const result = line2027.calculateLineScore(baseRun({
    LoPs: [1, 1, 0],
    exitBonus: true,
    evacuationZoneExit: true,
    tiles: [tile(), tile(item('checkpoint')), tile(), tile()],
  }));
  // checkpoint 3 + last section 6 + goal bonus 50 + evacuation-zone exit 30 + start 5
  assert.strictEqual(result.raw_score, 94);
  assert.strictEqual(result.score, 94);
});

test('2027: each evacuation multiplier has a 1.25 floor', () => {
  const result = line2027.calculateLineScore(baseRun({
    LoPs: [0, 6, 0],
    tiles: [tile(item('gap'))],
    rescueOrder: [{ victimType: 'LIVE', zoneType: 'GREEN' }],
  }));
  assert.strictEqual(result.raw_score, 15);
  assert.strictEqual(result.multiplier, 1.25);
  assert.strictEqual(result.score, 19);
});

test('2027: dead victim before both living victims still earns no multiplier', () => {
  const result = line2027.calculateLineScore(baseRun({
    rescueOrder: [
      { victimType: 'DEAD', zoneType: 'RED' },
      { victimType: 'LIVE', zoneType: 'GREEN' },
    ],
  }));
  assert.strictEqual(result.multiplier, 1.4);
});
