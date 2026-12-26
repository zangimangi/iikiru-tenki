'use strict';

/* ===== 判定ロジック（純粋関数。Node の単体テストからも利用する） ===== */

// 降水系の WMO weather_code
var PRECIP_CODES = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99];

// 降水確率の判定閾値（21%以上は「降る」）
var PROB_THRESHOLD = 21;
// 降水量の判定閾値（mm）
var PRECIP_THRESHOLD = 0.1;

function isRainHour(h) {
  if (!h) return false;
  if (h.prob !== null && h.prob !== undefined && h.prob >= PROB_THRESHOLD) return true;
  if (h.precip !== null && h.precip !== undefined && h.precip >= PRECIP_THRESHOLD) return true;
  if (PRECIP_CODES.indexOf(h.code) !== -1) return true;
  return false;
}

// Open-Meteo hourly レスポンスを {time, prob, precip, code, temp} の配列に変換
function buildHours(json) {
  var hr = json && json.hourly;
  if (!hr || !hr.time) return [];
  return hr.time.map(function (t, i) {
    return {
      time: t,
      prob: hr.precipitation_probability ? hr.precipitation_probability[i] : null,
      precip: hr.precipitation ? hr.precipitation[i] : null,
      code: hr.weather_code ? hr.weather_code[i] : null,
      temp: hr.temperature_2m ? hr.temperature_2m[i] : null
    };
  });
}

function hourOf(timeStr) {
  return parseInt(String(timeStr).slice(11, 13), 10);
}

// 指定日・開始時〜終了時（両端含む）の時間だけを取り出す。時刻は地点のローカル時刻文字列で比較する
function filterRange(hours, dateStr, startHour, endHour) {
  return hours.filter(function (h) {
    if (String(h.time).slice(0, 10) !== dateStr) return false;
    var hh = hourOf(h.time);
    return hh >= startHour && hh <= endHour;
  });
}

// 範囲内の時間から「降る/降らない」と最低・最高気温を決める。対象がなければ null
function judge(hours) {
  if (!hours || hours.length === 0) return null;
  var rain = hours.some(isRainHour);
  var temps = hours.map(function (h) { return h.temp; })
    .filter(function (v) { return typeof v === 'number' && !isNaN(v); });
  return {
    rain: rain,
    minTemp: temps.length ? Math.min.apply(null, temps) : null,
    maxTemp: temps.length ? Math.max.apply(null, temps) : null
  };
}

function judgeRange(json, dateStr, startHour, endHour) {
  return judge(filterRange(buildHours(json), dateStr, startHour, endHour));
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    PRECIP_CODES: PRECIP_CODES,
    PROB_THRESHOLD: PROB_THRESHOLD,
    PRECIP_THRESHOLD: PRECIP_THRESHOLD,
    isRainHour: isRainHour,
    buildHours: buildHours,
    filterRange: filterRange,
    judge: judge,
    judgeRange: judgeRange
  };
}

/* ===== ブラウザ側 ===== */
if (typeof document !== 'undefined') {
  (function () {
    var TOKYO = { lat: 35.6895, lon: 139.6917, name: '東京' };
    var state = { lat: TOKYO.lat, lon: TOKYO.lon, name: TOKYO.name };

    var placeEl = document.getElementById('place');
    var verdictEl = document.getElementById('verdict');
    var tempsEl = document.getElementById('temps');
    var statusEl = document.getElementById('status');
    var dateSel = document.getElementById('date-select');
    var startSel = document.getElementById('start-select');
    var endSel = document.getElementById('end-select');
    var searchInput = document.getElementById('search-input');
    var searchBtn = document.getElementById('search-btn');
    var candidatesEl = document.getElementById('candidates');

    function pad(n) { return (n < 10 ? '0' : '') + n; }
    function fmtDate(d) {
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }
    var WEEK = ['日', '月', '火', '水', '木', '金', '土'];

    // 日付セレクト: 今日〜6日後
    (function initDates() {
      var now = new Date();
      for (var i = 0; i < 7; i++) {
        var d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
        var opt = document.createElement('option');
        opt.value = fmtDate(d);
        opt.textContent = (i === 0 ? '今日 ' : '') + (d.getMonth() + 1) + '/' + d.getDate() + '（' + WEEK[d.getDay()] + '）';
        dateSel.appendChild(opt);
      }
    })();

    // 時刻セレクト: 0〜23時。デフォルトは現在時刻〜+3時間（23時まで）
    (function initHours() {
      var nowH = new Date().getHours();
      [startSel, endSel].forEach(function (sel) {
        for (var h = 0; h < 24; h++) {
          var opt = document.createElement('option');
          opt.value = String(h);
          opt.textContent = h + '時';
          sel.appendChild(opt);
        }
      });
      startSel.value = String(nowH);
      endSel.value = String(Math.min(nowH + 3, 23));
    })();

    function render(json) {
      var result = judgeRange(json, dateSel.value, parseInt(startSel.value, 10), parseInt(endSel.value, 10));
      placeEl.textContent = state.name;
      if (!result) {
        verdictEl.textContent = '―';
        tempsEl.textContent = '';
        document.body.className = 'unknown';
        return;
      }
      verdictEl.textContent = result.rain ? '降る' : '降らない';
      document.body.className = result.rain ? 'rain' : 'clear';
      if (result.minTemp !== null && result.maxTemp !== null) {
        tempsEl.textContent = '最低 ' + Math.round(result.minTemp) + '°　最高 ' + Math.round(result.maxTemp) + '°';
      } else {
        tempsEl.textContent = '';
      }
    }

    function load() {
      statusEl.textContent = '';
      var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + state.lat +
        '&longitude=' + state.lon +
        '&hourly=precipitation_probability,precipitation,weather_code,temperature_2m' +
        '&timezone=auto&forecast_days=7';
      fetch(url)
        .then(function (r) { if (!r.ok) throw new Error('fetch failed'); return r.json(); })
        .then(render)
        .catch(function () { statusEl.textContent = '天気を取得できませんでした'; });
    }

    // BigDataCloud で現在地の地名を引く（失敗したら「現在地」）
    function reverseName(lat, lon) {
      var url = 'https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=' + lat +
        '&longitude=' + lon + '&localityLanguage=ja';
      return fetch(url)
        .then(function (r) { return r.json(); })
        .then(function (j) {
          return j.city || j.locality || j.principalSubdivision || '現在地';
        })
        .catch(function () { return '現在地'; });
    }

    // 起動時: 現在地を自動取得。失敗したら東京にフォールバック
    function start() {
      if (!navigator.geolocation) {
        statusEl.textContent = '現在地を取得できませんでした';
        load();
        return;
      }
      navigator.geolocation.getCurrentPosition(
        function (pos) {
          state.lat = pos.coords.latitude;
          state.lon = pos.coords.longitude;
          reverseName(state.lat, state.lon).then(function (name) {
            state.name = name;
            load();
          });
        },
        function () {
          statusEl.textContent = '現在地を取得できませんでした';
          load();
        },
        { timeout: 8000, maximumAge: 600000 }
      );
    }

    // 手動の場所検索（Open-Meteo Geocodingは日本語名で候補が返らないため Nominatim を使う）
    function search() {
      var q = searchInput.value.trim();
      if (!q) return;
      var url = 'https://nominatim.openstreetmap.org/search?q=' + encodeURIComponent(q) +
        '&format=json&limit=5&accept-language=ja&addressdetails=1';
      fetch(url)
        .then(function (r) { return r.json(); })
        .then(function (results) {
          candidatesEl.innerHTML = '';
          var seen = {};
          (results || []).forEach(function (item) {
            var addr = item.address || {};
            var name = item.name || (item.display_name || '').split(',')[0];
            var parts = (item.display_name || '').split(',').map(function (p) { return p.trim(); });
            var region = addr.state || (parts.length >= 3 ? parts[1] : '') || addr.country || '';
            var key = name + '|' + region;
            if (!name || seen[key]) return;
            seen[key] = true;
            var li = document.createElement('li');
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = region ? name + '（' + region + '）' : name;
            btn.addEventListener('click', function () {
              state.lat = parseFloat(item.lat);
              state.lon = parseFloat(item.lon);
              state.name = name;
              candidatesEl.innerHTML = '';
              load();
            });
            li.appendChild(btn);
            candidatesEl.appendChild(li);
          });
          if (!results || results.length === 0 || candidatesEl.children.length === 0) {
            statusEl.textContent = '場所が見つかりませんでした';
          }
        })
        .catch(function () { statusEl.textContent = '場所を検索できませんでした'; });
    }

    searchBtn.addEventListener('click', search);
    searchInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') search(); });

    [dateSel, startSel, endSel].forEach(function (sel) {
      sel.addEventListener('change', function () {
        if (parseInt(endSel.value, 10) < parseInt(startSel.value, 10)) {
          endSel.value = startSel.value;
        }
        load();
      });
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }

    start();
  })();
}
