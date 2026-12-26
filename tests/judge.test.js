'use strict';

const assert = require('assert');
const path = require('path');
const { isRainHour, judgeRange, PRECIP_CODES } = require(path.join(__dirname, '..', 'app.js'));

function makeJson(rows) {
  // rows: [time, prob, precip, code, temp]
  return {
    hourly: {
      time: rows.map(r => r[0]),
      precipitation_probability: rows.map(r => r[1]),
      precipitation: rows.map(r => r[2]),
      weather_code: rows.map(r => r[3]),
      temperature_2m: rows.map(r => r[4])
    }
  };
}

const DATE = '2026-12-26';
let passed = 0;
function check(name, fn) { fn(); passed++; console.log('ok - ' + name); }

// 降水確率 21% ちょうど → 降る
check('prob 21% exactly -> rain', () => {
  const j = makeJson([[DATE + 'T13:00', 21, 0, 0, 10]]);
  assert.strictEqual(judgeRange(j, DATE + 'T13', DATE + 'T13', DATE).rain, true);
});

// 降水確率 20%（降水量0・晴れコード）→ 降らない ※確率だけでは降るにならない
check('prob 20%, precip 0, clear code -> no rain', () => {
  const j = makeJson([[DATE + 'T13:00', 20, 0, 0, 10]]);
  assert.strictEqual(judgeRange(j, DATE + 'T13', DATE + 'T13', DATE).rain, false);
});

// 降水確率 19% → 降らない
check('prob 19% -> no rain', () => {
  const j = makeJson([[DATE + 'T13:00', 19, 0, 1, 10]]);
  assert.strictEqual(judgeRange(j, DATE + 'T13', DATE + 'T13', DATE).rain, false);
});

// 降水量 0.1mm ちょうど → 降る（確率が低くても）
check('precip 0.1mm -> rain', () => {
  const j = makeJson([[DATE + 'T13:00', 0, 0.1, 0, 10]]);
  assert.strictEqual(judgeRange(j, DATE + 'T13', DATE + 'T13', DATE).rain, true);
});

// 降水量 0.09mm・確率20%・晴れ → 降らない
check('precip 0.09mm, prob 20% -> no rain', () => {
  const j = makeJson([[DATE + 'T13:00', 20, 0.09, 0, 10]]);
  assert.strictEqual(judgeRange(j, DATE + 'T13', DATE + 'T13', DATE).rain, false);
});

// 降水系コード（61: 雨）→ 確率・降水量が0でも降る
check('weather_code 61 -> rain', () => {
  const j = makeJson([[DATE + 'T13:00', 0, 0, 61, 10]]);
  assert.strictEqual(judgeRange(j, DATE + 'T13', DATE + 'T13', DATE).rain, true);
});

// 降水系コード一覧の代表値が全て降水扱い
check('all precip codes are rain', () => {
  PRECIP_CODES.forEach(c => {
    assert.strictEqual(isRainHour({ prob: 0, precip: 0, code: c, temp: 0 }), true, 'code ' + c);
  });
});

// 晴れコード 0/1/2 は降水扱いしない
check('clear codes -> no rain', () => {
  [0, 1, 2, 3, 45, 48].forEach(c => {
    assert.strictEqual(isRainHour({ prob: 0, precip: 0, code: c, temp: 0 }), false, 'code ' + c);
  });
});

// 範囲外の時間は無視する（範囲外だけ雨でも降らない）
check('out-of-range hours ignored', () => {
  const j = makeJson([
    [DATE + 'T10:00', 100, 5, 61, 3],
    [DATE + 'T13:00', 0, 0, 0, 10],
    [DATE + 'T14:00', 0, 0, 0, 12],
    [DATE + 'T20:00', 100, 5, 61, 20]
  ]);
  const r = judgeRange(j, DATE + 'T13', DATE + 'T14', DATE);
  assert.strictEqual(r.rain, false);
});

// 別日のデータは無視する
check('other date ignored', () => {
  const j = makeJson([
    ['2026-12-27T13:00', 100, 5, 61, 3],
    [DATE + 'T13:00', 0, 0, 0, 10]
  ]);
  assert.strictEqual(judgeRange(j, DATE + 'T13', DATE + 'T13', DATE).rain, false);
});

// 最低・最高気温は指定範囲ではなく対象日の1日全体で集計する（判定は範囲内のみ）
check('min/max temp from whole day, rain from range', () => {
  const j = makeJson([
    [DATE + 'T10:00', 0, 0, 0, -5],
    [DATE + 'T13:00', 0, 0, 0, 8],
    [DATE + 'T14:00', 0, 0, 0, 15],
    [DATE + 'T15:00', 0, 0, 0, 11],
    [DATE + 'T20:00', 0, 0, 0, 30]
  ]);
  const r = judgeRange(j, DATE + 'T13', DATE + 'T15', DATE);
  assert.strictEqual(r.rain, false);
  assert.strictEqual(r.minTemp, -5);
  assert.strictEqual(r.maxTemp, 30);
});

// 気温は別日のデータを含めない（対象日の1日分のみ）
check('temps exclude other dates', () => {
  const j = makeJson([
    ['2026-12-27T10:00', 0, 0, 0, -20],
    [DATE + 'T13:00', 0, 0, 0, 8],
    ['2026-12-27T20:00', 0, 0, 0, 40]
  ]);
  const r = judgeRange(j, DATE + 'T13', DATE + 'T13', DATE);
  assert.strictEqual(r.minTemp, 8);
  assert.strictEqual(r.maxTemp, 8);
});

// 範囲内にデータがなければ null
check('empty range -> null', () => {
  const j = makeJson([[DATE + 'T13:00', 0, 0, 0, 10]]);
  assert.strictEqual(judgeRange(j, DATE + 'T18', DATE + 'T20', DATE), null);
});

// null の確率・降水量は判定に使わない
check('null prob/precip handled', () => {
  assert.strictEqual(isRainHour({ prob: null, precip: null, code: 0, temp: 5 }), false);
  assert.strictEqual(isRainHour({ prob: null, precip: null, code: 80, temp: 5 }), true);
});

const NEXT = '2026-12-27';

// 日付をまたぐ範囲: 翌日1時の雨を拾う
check('cross-day range: rain next day -> rain', () => {
  const j = makeJson([
    [DATE + 'T22:00', 0, 0, 0, 5],
    [DATE + 'T23:00', 0, 0, 0, 4],
    [NEXT + 'T00:00', 0, 0, 0, 3],
    [NEXT + 'T01:00', 30, 0, 0, 2]
  ]);
  assert.strictEqual(judgeRange(j, DATE + 'T22', NEXT + 'T01', DATE).rain, true);
});

// 日付をまたぐ範囲: 終了後の雨は拾わない
check('cross-day range: rain after end excluded', () => {
  const j = makeJson([
    [DATE + 'T22:00', 0, 0, 0, 5],
    [NEXT + 'T01:00', 0, 0, 0, 3],
    [NEXT + 'T03:00', 40, 0, 0, 2]
  ]);
  assert.strictEqual(judgeRange(j, DATE + 'T22', NEXT + 'T01', DATE).rain, false);
});

// 最高・最低は開始日の1日分から集計する（範囲内の翌日の気温は混ぜない）
check('daily extremes from start day only', () => {
  const j = makeJson([
    [DATE + 'T10:00', 0, 0, 0, 9],
    [DATE + 'T22:00', 0, 0, 0, 2],
    [NEXT + 'T01:00', 0, 0, 0, -5]
  ]);
  const r = judgeRange(j, DATE + 'T22', NEXT + 'T01', DATE);
  assert.strictEqual(r.maxTemp, 9);
  assert.strictEqual(r.minTemp, 2);
});

console.log('\nAll ' + passed + ' tests passed.');
