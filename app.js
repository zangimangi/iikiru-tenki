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

// 降る／降らないは指定範囲で判定し、最低・最高気温は対象日の1日全体（0〜23時）から集計する
function judgeRange(json, dateStr, startHour, endHour) {
  var hours = buildHours(json);
  var ranged = judge(filterRange(hours, dateStr, startHour, endHour));
  if (!ranged) return null;
  var day = judge(filterRange(hours, dateStr, 0, 23));
  return {
    rain: ranged.rain,
    minTemp: day ? day.minTemp : null,
    maxTemp: day ? day.maxTemp : null
  };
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
    var STORAGE_KEY = 'furuka-furanai-places-v1';

    // 地点リスト: 先頭は現在地（localStorageに保存しない・削除不可）、
    // 以降は検索で追加した地点（localStorageに保存する）
    var places = [{ name: TOKYO.name, sub: '', lat: TOKYO.lat, lon: TOKYO.lon }];
    var currentIndex = 0;

    var displayEl = document.getElementById('display');
    var tabInner = document.getElementById('tab-inner');
    var placeEl = document.getElementById('place');
    var dotsEl = document.getElementById('dots');
    var verdictEl = document.getElementById('verdict');
    var tempsEl = document.getElementById('temps');
    var statusEl = document.getElementById('status');
    var dateSel = document.getElementById('date-select');
    var startSel = document.getElementById('start-select');
    var endSel = document.getElementById('end-select');
    var prevPlaceEl = document.getElementById('prev-place');
    var nextPlaceEl = document.getElementById('next-place');
    var panelEl = document.getElementById('panel');
    var expandBtn = document.getElementById('expand-btn');
    var placeBtn = document.getElementById('place-btn');
    var timeBtn = document.getElementById('time-btn');
    var presetBtn = document.getElementById('preset-now');
    var installBtn = document.getElementById('install-btn');
    var refreshBtn = document.getElementById('refresh-btn');
    var installSheet = document.getElementById('install-sheet');
    var installCloseBtn = document.getElementById('install-close');
    var popupEl = document.getElementById('place-popup');
    var popupCloseBtn = document.getElementById('popup-close');
    var popupSearchInput = document.getElementById('popup-search-input');
    var popupSearchBtn = document.getElementById('popup-search-btn');
    var popupCandidatesEl = document.getElementById('popup-candidates');
    var placeListEl = document.getElementById('place-list');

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

    function currentPlace() { return places[currentIndex]; }

    // 保存済み地点の読み込み（壊れたデータは無視する）
    function loadSavedPlaces() {
      try {
        var arr = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
        if (!Array.isArray(arr)) return [];
        return arr.filter(function (p) {
          return p && typeof p.name === 'string' && isFinite(Number(p.lat)) && isFinite(Number(p.lon));
        }).map(function (p) {
          return {
            name: p.name,
            sub: typeof p.sub === 'string' ? p.sub : '',
            lat: Number(p.lat),
            lon: Number(p.lon)
          };
        });
      } catch (e) {
        return [];
      }
    }

    // 現在地（先頭）を除いた地点だけを保存する
    function savePlaces() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(places.slice(1)));
      } catch (e) { /* 保存できなくても動作は続ける */ }
    }

    function renderDots() {
      dotsEl.innerHTML = '';
      if (places.length <= 1) {
        dotsEl.hidden = true;
        return;
      }
      dotsEl.hidden = false;
      places.forEach(function (p, i) {
        var d = document.createElement('span');
        d.className = 'dot' + (i === currentIndex ? ' active' : '');
        dotsEl.appendChild(d);
      });
    }

    // 表示エリアの左右端に前／次の地点名を薄く出す（端ではその側を空にする）
    // 現在地は常にタブの一番左（places[0]）に固定し、ラベルでも現在地と分かるようにする
    function tabLabel(idx) {
      var p = places[idx];
      return idx === 0 && p.name !== '現在地' ? '現在地（' + p.name + '）' : p.name;
    }
    function renderNeighbors() {
      prevPlaceEl.textContent = currentIndex > 0 ? tabLabel(currentIndex - 1) : '';
      nextPlaceEl.textContent = currentIndex < places.length - 1 ? tabLabel(currentIndex + 1) : '';
    }

    // ポップアップ内の地点一覧（先頭は現在地で削除不可、登録地点には×を付ける）
    function renderPlaceList() {
      placeListEl.innerHTML = '';
      places.forEach(function (p, idx) {
        var li = document.createElement('li');
        li.className = 'place-row' + (idx === currentIndex ? ' active' : '');
        var label = document.createElement('span');
        label.className = 'place-row-name';
        label.textContent = tabLabel(idx);
        label.addEventListener('click', function () { switchTo(idx); });
        li.appendChild(label);
        if (idx === 0) {
          var note = document.createElement('span');
          note.className = 'place-note';
          note.textContent = '削除不可';
          li.appendChild(note);
        } else {
          var x = document.createElement('button');
          x.type = 'button';
          x.className = 'chip-x';
          x.textContent = '×';
          x.setAttribute('aria-label', p.name + 'を削除');
          x.addEventListener('click', function () { removePlace(idx); });
          li.appendChild(x);
        }
        placeListEl.appendChild(li);
      });
    }

    function switchTo(idx) {
      if (idx < 0 || idx >= places.length) return; // 端では止まる（ループしない）
      if (idx === currentIndex) return;
      var dir = currentIndex === -1 ? 0 : (idx > currentIndex ? 1 : -1);
      currentIndex = idx;
      placeEl.textContent = tabLabel(currentIndex);
      renderDots();
      renderNeighbors();
      renderPlaceList();
      // タブの中身を切替方向へスライドさせる
      if (dir !== 0) {
        tabInner.classList.remove('anim-next', 'anim-prev');
        void tabInner.offsetWidth; // アニメーションを再発火させる
        tabInner.classList.add(dir > 0 ? 'anim-next' : 'anim-prev');
      }
      load();
    }

    function removePlace(idx) {
      if (idx < 1 || idx >= places.length) return; // 現在地は削除不可
      var wasCurrent = idx === currentIndex;
      places.splice(idx, 1);
      savePlaces();
      if (wasCurrent) {
        currentIndex = -1; // switchTo(0) を確実に実行させる
        switchTo(0);
      } else {
        if (currentIndex > idx) currentIndex--;
        renderDots();
        renderNeighbors();
        renderPlaceList();
      }
    }

    function sameCoord(a, b) {
      return Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;
    }

    // 検索で選んだ地点を追加する。登録済みなら追加せず切り替えだけ行う
    function addOrSwitch(p) {
      for (var i = 0; i < places.length; i++) {
        if (sameCoord(places[i], p)) {
          switchTo(i);
          return;
        }
      }
      places.push(p);
      savePlaces();
      currentIndex = -1; // switchTo を確実に実行させる
      switchTo(places.length - 1);
    }

    function render(json) {
      var result = judgeRange(json, dateSel.value, parseInt(startSel.value, 10), parseInt(endSel.value, 10));
      placeEl.textContent = tabLabel(currentIndex);
      if (!result) {
        verdictEl.textContent = '―';
        tempsEl.textContent = '';
        document.body.className = 'unknown';
        return;
      }
      verdictEl.textContent = result.rain ? '降る' : '降らない';
      document.body.className = result.rain ? 'rain' : 'clear';
      if (result.minTemp !== null && result.maxTemp !== null) {
        // 左＝最高（赤）、右＝最低（青）
        tempsEl.textContent = '';
        var maxSpan = document.createElement('span');
        maxSpan.className = 'temp-max';
        maxSpan.textContent = '最高 ' + Math.round(result.maxTemp) + '℃';
        var minSpan = document.createElement('span');
        minSpan.className = 'temp-min';
        minSpan.textContent = '最低 ' + Math.round(result.minTemp) + '℃';
        tempsEl.appendChild(maxSpan);
        tempsEl.appendChild(document.createTextNode('　'));
        tempsEl.appendChild(minSpan);
      } else {
        tempsEl.textContent = '';
      }
    }

    function load() {
      statusEl.textContent = '';
      var p = currentPlace();
      var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + p.lat +
        '&longitude=' + p.lon +
        '&hourly=precipitation_probability,precipitation,weather_code,temperature_2m' +
        '&timezone=auto&forecast_days=7';
      return fetch(url)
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
          places[0].lat = pos.coords.latitude;
          places[0].lon = pos.coords.longitude;
          reverseName(places[0].lat, places[0].lon).then(function (name) {
            places[0].name = name;
            renderNeighbors();
            renderPlaceList();
            if (currentIndex === 0) load();
          });
        },
        function () {
          statusEl.textContent = '現在地を取得できませんでした';
          if (currentIndex === 0) load();
        },
        { timeout: 8000, maximumAge: 600000 }
      );
    }

    // 更新ボタン: ページ自体をリロードして、最新データの取り込みと画面リフレッシュを同時に行う
    // （リロード後は初期表示＝現在地タブに戻る）
    refreshBtn.addEventListener('click', function () {
      refreshBtn.classList.add('busy');
      location.reload();
    });

    // 手動の場所検索（Open-Meteo Geocodingは日本語名で候補が返らないため Nominatim を使う）
    // 候補を選んだら afterPick（任意）を呼ぶ
    function searchPlaces(inputEl, listEl, afterPick) {
      var q = inputEl.value.trim();
      if (!q) return;
      var url = 'https://nominatim.openstreetmap.org/search?q=' + encodeURIComponent(q) +
        '&format=json&limit=5&accept-language=ja&addressdetails=1';
      fetch(url)
        .then(function (r) { return r.json(); })
        .then(function (results) {
          listEl.innerHTML = '';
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
              listEl.innerHTML = '';
              addOrSwitch({
                name: name,
                sub: region,
                lat: parseFloat(item.lat),
                lon: parseFloat(item.lon)
              });
              if (afterPick) afterPick();
            });
            li.appendChild(btn);
            listEl.appendChild(li);
          });
          if (!results || results.length === 0 || listEl.children.length === 0) {
            statusEl.textContent = '場所が見つかりませんでした';
          }
        })
        .catch(function () { statusEl.textContent = '場所を検索できませんでした'; });
    }

    // フッター上の展開パネル（時間指定）の開閉。シェブロンと時計アイコンの両方から切り替える
    var panelOpen = false;
    function setPanel(open) {
      panelOpen = open;
      panelEl.classList.toggle('open', open);
      panelEl.setAttribute('aria-hidden', open ? 'false' : 'true');
      expandBtn.classList.toggle('open', open);
      expandBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    expandBtn.addEventListener('click', function () { setPanel(!panelOpen); });
    timeBtn.addEventListener('click', function () { setPanel(!panelOpen); });

    // プリセット: 今日の現在時刻〜+3時間（23時まで）をセットして再判定
    presetBtn.addEventListener('click', function () {
      var now = new Date();
      dateSel.value = fmtDate(now);
      startSel.value = String(now.getHours());
      endSel.value = String(Math.min(now.getHours() + 3, 23));
      load();
    });

    // ホーム画面に追加: インストールプロンプトが使える環境ではそれを呼び、
    // 使えない環境では共有メニューからの追加を案内するシートを出す。
    // すでにホーム画面から起動している（standalone）場合はボタン自体を出さない
    var deferredPrompt = null;
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredPrompt = e;
    });
    window.addEventListener('appinstalled', function () {
      deferredPrompt = null;
      installBtn.hidden = true;
    });
    var isStandalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
    if (isStandalone) installBtn.hidden = true;
    installBtn.addEventListener('click', function () {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        deferredPrompt.userChoice.then(function () { deferredPrompt = null; });
      } else {
        installSheet.hidden = false;
      }
    });
    installCloseBtn.addEventListener('click', function () { installSheet.hidden = true; });
    installSheet.addEventListener('click', function (e) {
      if (e.target === installSheet) installSheet.hidden = true;
    });

    // 地点設定ポップアップの開閉
    function openPopup() {
      renderPlaceList();
      popupEl.hidden = false;
    }
    function closePopup() {
      popupEl.hidden = true;
      popupCandidatesEl.innerHTML = '';
    }
    placeBtn.addEventListener('click', openPopup);
    popupCloseBtn.addEventListener('click', closePopup);
    popupEl.addEventListener('click', function (e) { if (e.target === popupEl) closePopup(); });
    popupSearchBtn.addEventListener('click', function () {
      searchPlaces(popupSearchInput, popupCandidatesEl, closePopup);
    });
    popupSearchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') searchPlaces(popupSearchInput, popupCandidatesEl, closePopup);
    });

    [dateSel, startSel, endSel].forEach(function (sel) {
      sel.addEventListener('change', function () {
        if (parseInt(endSel.value, 10) < parseInt(startSel.value, 10)) {
          endSel.value = startSel.value;
        }
        load();
      });
    });

    // 表示エリアの左右スワイプ／ドラッグで地点を切り替える（閾値50px、横移動が縦より大きい場合のみ）
    var swipeStart = null;
    function swipeBegin(x, y) { swipeStart = { x: x, y: y }; }
    function swipeFinish(x, y) {
      if (!swipeStart) return;
      var dx = x - swipeStart.x;
      var dy = y - swipeStart.y;
      swipeStart = null;
      if (Math.abs(dx) < 50 || Math.abs(dx) <= Math.abs(dy)) return;
      switchTo(dx < 0 ? currentIndex + 1 : currentIndex - 1);
    }
    displayEl.addEventListener('touchstart', function (e) {
      var t = e.changedTouches[0];
      swipeBegin(t.clientX, t.clientY);
    }, { passive: true });
    displayEl.addEventListener('touchend', function (e) {
      var t = e.changedTouches[0];
      swipeFinish(t.clientX, t.clientY);
    }, { passive: true });
    displayEl.addEventListener('mousedown', function (e) { swipeBegin(e.clientX, e.clientY); });
    displayEl.addEventListener('mouseup', function (e) { swipeFinish(e.clientX, e.clientY); });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }

    // 保存済み地点を復元してから開始する（初期表示は常に現在地）
    places = places.concat(loadSavedPlaces());
    renderDots();
    renderNeighbors();
    renderPlaceList();

    start();
  })();
}
