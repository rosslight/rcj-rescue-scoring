const { test, before, after } = require('node:test');
const assert = require('node:assert');
const db = require('./helpers/db');
const { startApi, guarded } = require('./helpers/api');
const { ACCESSLEVELS } = require('../models/user');

let models;
let fixtures;
let initRunData;
let lineCourse;
let roundsApi;
let mapsApi;
let runsApi;

before(async () => {
  await db.start();
  const competition = require('../models/competition');
  const { lineMap, tileType } = require('../models/lineMap');
  const { lineRun } = require('../models/lineRun');
  models = { ...competition, lineMap, tileType, lineRun };
  await db.waitFor(() => tileType.findById('58cfd6549792e9313b1610e0').lean());
  fixtures = require('./helpers/fixtures');
  initRunData = require('../helper/initRunData');
  lineCourse = require('../helper/lineCourse');

  roundsApi = await startApi('/api/rounds', guarded(require('../routes/api/rounds')));
  mapsApi = await startApi('/api/maps/line', guarded(require('../routes/api/lineMaps')));
  runsApi = await startApi('/api/runs/line', guarded(require('../routes/api/lineRuns')));
});

after(async () => {
  if (roundsApi) await roundsApi.close();
  if (mapsApi) await mapsApi.close();
  if (runsApi) await runsApi.close();
  await db.stop();
});

function admin(comp) {
  return {
    superDuperAdmin: false,
    admin: true,
    competitions: [{ id: comp._id, accessLevel: ACCESSLEVELS.ADMIN, role: [] }],
  };
}

function judge(comp) {
  return {
    superDuperAdmin: false,
    admin: false,
    competitions: [{ id: comp._id, accessLevel: ACCESSLEVELS.JUDGE, role: [] }],
  };
}

async function setup(direction = 'DEFAULT') {
  const comp = await fixtures.createCompetition(`entry-direction-${Math.random()}`, '2026', '2024E');
  const round = await models.round.create({ competition: comp._id, name: 'R1', lineDirection: direction });
  return { comp, round };
}

function tileIndexes(map) {
  return Object.fromEntries(map.tiles.map((tile) => [`${tile.x},${tile.y}`, tile.index]));
}

async function createDirectionMap(comp, victims = { live: 0, dead: 0 }) {
  const [plain, end, cross] = await Promise.all([
    models.tileType.findOne({ gaps: 0, intersections: 0, seesaw: 0 }).lean(),
    models.tileType.findById('58cfd6549792e9313b1610e0').lean(),
    models.tileType.create({
      image: `test-cross-${Math.random()}.png`,
      gaps: 0,
      intersections: 1,
      seesaw: 0,
      paths: { top: 'bottom', right: 'left', bottom: 'top', left: 'right' },
    }),
  ]);
  const empty = { obstacles: 0, speedbumps: 0, rampPoints: false };
  const tiles = [
    { x: 0, y: 0, z: 0, rot: 0, tileType: plain._id, index: [0], next: ['1,0,0'], next_dir: ['right'], items: empty },
    { x: 1, y: 0, z: 0, rot: 0, tileType: cross._id, index: [1], next: ['2,0,0'], next_dir: ['right'], items: empty },
    { x: 2, y: 0, z: 0, rot: 0, tileType: end._id, index: [2], next: [], next_dir: [], items: empty },
    { x: 1, y: -1, z: 0, rot: 0, tileType: end._id, index: [], next: [], next_dir: [], items: empty },
    { x: 1, y: 1, z: 0, rot: 0, tileType: end._id, index: [], next: [], next_dir: [], items: empty },
  ];
  const { insertedId } = await models.lineMap.collection.insertOne({
    competition: comp._id,
    league: 'LineNL',
    name: `direction-${Math.random()}`,
    tileSet: comp._id,
    finished: true,
    width: 3,
    length: 3,
    height: 1,
    indexCount: 3,
    victims,
    EvacuationAreaLoPIndex: 0,
    startTile: { x: 0, y: 0, z: 0 },
    startTile2: { x: -1, y: -1, z: -1 },
    tiles,
  });
  return { id: insertedId, originalIndexes: tileIndexes({ tiles }) };
}

test('round API validates and persists the Entry direction', async () => {
  const { comp } = await setup();
  roundsApi.setUser(admin(comp));

  const created = await roundsApi.request('POST', '/api/rounds', {
    competition: comp._id,
    name: 'Direction round',
    lineDirection: 'LEFT',
  });
  assert.strictEqual(created.status, 201);
  const { id } = await created.json();
  assert.strictEqual((await models.round.findById(id).lean()).lineDirection, 'LEFT');

  const updated = await roundsApi.request('PUT', `/api/rounds/${id}`, { lineDirection: 'right' });
  assert.strictEqual(updated.status, 200);
  assert.strictEqual((await updated.json()).lineDirection, 'RIGHT');
  assert.strictEqual((await models.round.findById(id).lean()).lineDirection, 'RIGHT');

  assert.strictEqual((await roundsApi.request('PUT', `/api/rounds/${id}`, { lineDirection: 'UP' })).status, 400);
  assert.strictEqual((await models.round.findById(id).lean()).lineDirection, 'RIGHT');
  assert.strictEqual((await roundsApi.request('POST', '/api/rounds', {
    competition: comp._id,
    name: 'Invalid direction',
    lineDirection: 'UP',
  })).status, 400);
});

test('run initialization and map GET use the same direction and retain its snapshot', async () => {
  const { comp, round } = await setup('LEFT');
  const { id, originalIndexes } = await createDirectionMap(comp);

  const run = await initRunData.initLine({
    map: id,
    round: { lineDirection: round.lineDirection },
    started: false,
    isNL: true,
    nl: {},
  }, '2024E');
  assert.strictEqual(run.lineDirection, 'LEFT');
  assert.deepStrictEqual(tileIndexes(run.map), {
    '0,0': [0],
    '1,0': [1],
    '2,0': [],
    '1,-1': [2],
    '1,1': [],
  });
  assert.strictEqual(run.tiles[1].scoredItems[0].item, 'intersection');

  mapsApi.setUser(admin(comp));
  const leftResponse = await mapsApi.request('GET', `/api/maps/line/${id}?populate=true&direction=LEFT`);
  assert.strictEqual(leftResponse.status, 200);
  const leftMap = await leftResponse.json();
  assert.deepStrictEqual(tileIndexes(leftMap), tileIndexes(run.map));

  const defaultResponse = await mapsApi.request('GET', `/api/maps/line/${id}?populate=true&direction=DEFAULT`);
  assert.strictEqual(defaultResponse.status, 200);
  assert.deepStrictEqual(tileIndexes(await defaultResponse.json()), originalIndexes);

  // A captured non-default direction wins if the round is subsequently changed.
  const snapshot = await initRunData.initLine({
    map: id,
    round: { lineDirection: 'RIGHT' },
    lineDirection: run.lineDirection,
    started: false,
    isNL: true,
    nl: {},
  }, '2024E');
  assert.strictEqual(snapshot.lineDirection, 'LEFT');
  assert.deepStrictEqual(tileIndexes(snapshot.map), tileIndexes(run.map));

  snapshot.started = true;
  assert.strictEqual(await initRunData.initLine(snapshot, '2024E'), null);
  assert.strictEqual(snapshot.lineDirection, 'LEFT');
});

test('the final Entry rescue ends the run even without a client status-3 request', async () => {
  const { comp, round } = await setup('LEFT');
  const { id: map } = await createDirectionMap(comp, { live: 1, dead: 1 });
  const [field, team] = await Promise.all([
    models.field.create({ competition: comp._id, name: 'F1' }),
    models.team.create({ competition: comp._id, name: 'T1', league: 'LineNL' }),
  ]);

  runsApi.setUser(admin(comp));
  const created = await runsApi.request('POST', '/api/runs/line', {
    competition: comp._id, round: round._id, field: field._id, team: team._id, map,
  });
  assert.strictEqual(created.status, 201);
  const { id } = await created.json();

  runsApi.setUser(judge(comp));
  assert.strictEqual((await runsApi.request('GET', `/api/runs/line/${id}`)).status, 200);
  const rescued = await runsApi.request('PUT', `/api/runs/line/${id}`, {
    status: 2,
    rescueOrder: [
      { victimType: 'LIVE', zoneType: 'GREEN' },
      { victimType: 'DEAD', zoneType: 'GREEN' },
    ],
  });
  assert.strictEqual(rescued.status, 200);
  const stored = await models.lineRun.findById(id).lean();
  assert.strictEqual(stored.ended, true);
  assert.strictEqual(stored.status, 3);
  assert.strictEqual(stored.rescueOrder.length, 2);
  assert.strictEqual((await runsApi.request('PUT', `/api/runs/line/${id}`, { LoPs: [1] })).status, 409);
});

async function createRepeatedHazardMap(comp, directions) {
  const { plain, gap } = await fixtures.lineTileTypes();
  const empty = { obstacles: 0, speedbumps: 0, rampPoints: false };
  const { insertedId } = await models.lineMap.collection.insertOne({
    competition: comp._id,
    league: 'LineNL',
    name: `repeat-${Math.random()}`,
    tileSet: comp._id,
    finished: true,
    width: 2,
    length: 1,
    height: 1,
    indexCount: 2,
    victims: { live: 0, dead: 0 },
    EvacuationAreaLoPIndex: 0,
    startTile: { x: 0, y: 0, z: 0 },
    startTile2: { x: -1, y: -1, z: -1 },
    tiles: [
      { x: 0, y: 0, z: 0, rot: 0, tileType: plain._id, index: [], next: [], next_dir: [], items: empty },
      { x: 1, y: 0, z: 0, rot: 0, tileType: gap._id, index: [0, 1], next: [], next_dir: directions, items: empty },
    ],
  });
  return insertedId;
}

test('2024E initialization offers a hazard only once per intended direction', async () => {
  const { comp } = await setup();
  const sameId = await createRepeatedHazardMap(comp, ['right', 'right']);
  const same = await initRunData.initLine({ map: sameId, started: false, isNL: true, nl: {} }, '2024E');
  assert.deepStrictEqual(same.tiles.map((tile) => tile.scoredItems.map((item) => item.item)), [['gap'], []]);
  assert.strictEqual(same.tiles[0].scoredItems[0].source, '1,0,0');
  assert.strictEqual(same.tiles[0].scoredItems[0].direction, 'right');

  const oppositeId = await createRepeatedHazardMap(comp, ['right', 'left']);
  const opposite = await initRunData.initLine({ map: oppositeId, started: false, isNL: true, nl: {} }, '2024E');
  assert.deepStrictEqual(opposite.tiles.map((tile) => tile.scoredItems.map((item) => item.item)), [['gap'], ['gap']]);
});

async function createRampPassMap(comp, oppositeDirection) {
  const { plain } = await fixtures.lineTileTypes();
  const horizontal = { obstacles: 0, speedbumps: 0, rampPoints: false };
  const inclined = { obstacles: 0, speedbumps: 0, rampPoints: true };
  const secondDirection = oppositeDirection ? 'left' : 'right';
  const { insertedId } = await models.lineMap.collection.insertOne({
    competition: comp._id,
    league: 'LineNL',
    name: `ramp-passes-${Math.random()}`,
    tileSet: comp._id,
    finished: true,
    width: 4,
    length: 1,
    height: 2,
    indexCount: 7,
    victims: { live: 0, dead: 0 },
    EvacuationAreaLoPIndex: 0,
    startTile: { x: 0, y: 0, z: 0 },
    startTile2: { x: -1, y: -1, z: -1 },
    tiles: [
      { x: 0, y: 0, z: 0, rot: 0, tileType: plain._id, index: oppositeDirection ? [1, 5] : [1, 4], next: [], next_dir: ['right', secondDirection], items: inclined },
      { x: 1, y: 0, z: 0, rot: 0, tileType: plain._id, index: oppositeDirection ? [2, 4] : [2, 5], next: [], next_dir: ['right', secondDirection], items: inclined },
      { x: 2, y: 0, z: 1, rot: 0, tileType: plain._id, index: [3], next: [], next_dir: ['right'], items: horizontal },
      { x: 3, y: 0, z: 0, rot: 0, tileType: plain._id, index: [6], next: [], next_dir: ['right'], items: horizontal },
    ],
  });
  return insertedId;
}

test('2024E ramps score on the following horizontal tile once per travel direction', async () => {
  const { comp } = await setup();
  const opposite = await initRunData.initLine({
    map: await createRampPassMap(comp, true), started: false, isNL: true, nl: {},
  }, '2024E');
  assert.deepStrictEqual(opposite.tiles.map((tile) => tile.scoredItems.map((item) => item.item)), [
    [], [], [], ['ramp'], [], [], ['ramp'],
  ]);
  assert.strictEqual(opposite.tiles[3].scoredItems[0].direction, 'right');
  assert.strictEqual(opposite.tiles[6].scoredItems[0].direction, 'left');

  const repeated = await initRunData.initLine({
    map: await createRampPassMap(comp, false), started: false, isNL: true, nl: {},
  }, '2024E');
  assert.deepStrictEqual(repeated.tiles.map((tile) => tile.scoredItems.map((item) => item.item)), [
    [], [], [], ['ramp'], [], [], [],
  ]);
});

test('an explicit start checkpoint does not add a phantom LoP section or decrement twice', async () => {
  const { comp } = await setup();
  const { plain } = await fixtures.lineTileTypes();
  const empty = { obstacles: 0, speedbumps: 0, rampPoints: false };
  const { insertedId } = await models.lineMap.collection.insertOne({
    competition: comp._id,
    league: 'LineNL',
    name: `start-checkpoint-${Math.random()}`,
    tileSet: comp._id,
    finished: true,
    width: 2,
    length: 1,
    height: 1,
    indexCount: 2,
    victims: { live: 0, dead: 0 },
    EvacuationAreaLoPIndex: 2,
    startTile: { x: 0, y: 0, z: 0 },
    startTile2: { x: -1, y: -1, z: -1 },
    tiles: [
      { x: 0, y: 0, z: 0, rot: 0, tileType: plain._id, index: [0], next: [], next_dir: [], items: empty, checkPoint: true },
      { x: 1, y: 0, z: 0, rot: 0, tileType: plain._id, index: [1], next: [], next_dir: [], items: empty, checkPoint: true },
    ],
  });

  const run = await initRunData.initLine({ map: insertedId, started: false, isNL: true, nl: {} }, '2024E');
  assert.deepStrictEqual(run.tiles.map((tile) => tile.scoredItems.map((item) => item.item)), [[], ['checkpoint']]);
  assert.deepStrictEqual(run.LoPs, [0, 0]);
  assert.strictEqual(run.map.EvacuationAreaLoPIndex, 1);

  const reusedMap = await models.lineMap.findById(insertedId).populate('tiles.tileType').lean();
  lineCourse.applyEntryDirection(reusedMap, 'DEFAULT');
  lineCourse.applyEntryDirection(reusedMap, 'DEFAULT');
  assert.strictEqual(reusedMap.EvacuationAreaLoPIndex, 1);
});
