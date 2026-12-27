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

// 開始〜終了（両端含む、日付またぎ可）の時間だけを取り出す。
// キーは地点ローカル時刻の 'YYYY-MM-DDTHH' で、文字列比較で範囲判定する
function filterRange(hours, startKey, endKey) {
  return hours.filter(function (h) {
    var k = String(h.time).slice(0, 13);
    return k >= startKey && k <= endKey;
  });
}

// 指定日の1日分だけを取り出す（最高・最低気温の集計用）
function filterDay(hours, dateStr) {
  return hours.filter(function (h) { return String(h.time).slice(0, 10) === dateStr; });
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

// 降る／降らないは指定範囲（日付またぎ可）で判定し、最低・最高気温は開始日の1日全体から集計する
function judgeRange(json, startKey, endKey, dayDate) {
  var hours = buildHours(json);
  var ranged = judge(filterRange(hours, startKey, endKey));
  if (!ranged) return null;
  var day = judge(filterDay(hours, dayDate));
  return {
    rain: ranged.rain,
    minTemp: day ? day.minTemp : null,
    maxTemp: day ? day.maxTemp : null
  };
}

function pad2(n) { return (n < 10 ? '0' : '') + n; }

// 現在気温: 取得済みの時間別データから、その地点のローカル時刻での現在の時間帯の気温を取る。
// 地点のローカル時刻はレスポンスの utc_offset_seconds から算出する（端末のタイムゾーンでは判定しない）。
// 該当する時間帯のデータがなければ null
function currentTempOf(json) {
  if (!json || typeof json.utc_offset_seconds !== 'number') return null;
  var hours = buildHours(json);
  if (hours.length === 0) return null;
  var local = new Date(Date.now() + json.utc_offset_seconds * 1000);
  var key = local.getUTCFullYear() + '-' + pad2(local.getUTCMonth() + 1) + '-' + pad2(local.getUTCDate()) +
    'T' + pad2(local.getUTCHours());
  for (var i = 0; i < hours.length; i++) {
    if (String(hours[i].time).slice(0, 13) === key) {
      var t = hours[i].temp;
      return (typeof t === 'number' && !isNaN(t)) ? t : null;
    }
  }
  return null;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    PRECIP_CODES: PRECIP_CODES,
    PROB_THRESHOLD: PROB_THRESHOLD,
    PRECIP_THRESHOLD: PRECIP_THRESHOLD,
    isRainHour: isRainHour,
    buildHours: buildHours,
    filterRange: filterRange,
    filterDay: filterDay,
    judge: judge,
    judgeRange: judgeRange,
    currentTempOf: currentTempOf
  };
}

/* ===== ブラウザ側 ===== */
if (typeof document !== 'undefined') {
  // ダブルタップズーム防止のJSガード（Stardy 0.0.8／ゴキブリポーカー v1.4.7 と同一方式）
  // CSS の touch-action: manipulation だけでは iOS ホーム画面版で止め切れないため併用する。
  // ピンチ（マルチタッチ）と入力欄は除外。副作用: 300ms以内の連打は2回目のclickが抑止される。
  (function () {
    var lastTouchEnd = 0;
    document.addEventListener('touchend', function (e) {
      if (e.touches && e.touches.length > 0) { lastTouchEnd = 0; return; }
      var tgt = e.target;
      if (tgt && tgt.closest && tgt.closest('input, textarea, select, [contenteditable]')) { lastTouchEnd = 0; return; }
      var now = Date.now();
      if (now - lastTouchEnd <= 300) { e.preventDefault(); lastTouchEnd = 0; }
      else lastTouchEnd = now;
    }, { passive: false });
  })();

  (function () {
    var TOKYO = { lat: 35.6895, lon: 139.6917, name: '東京' };
    var STORAGE_KEY = 'iikiru-tenki-places-v1';
    var LEGACY_STORAGE_KEY = 'furuka-furanai-places-v1'; // リポジトリ名変更前のキー（引き継ぎ用）
    var CARD_GAP = 12; // style.css の .track の gap と合わせる

    // 地点リスト: 先頭は現在地（localStorageに保存しない・削除不可）、
    // 以降は検索で追加した地点（localStorageに保存する）
    var places = [{ name: TOKYO.name, sub: '', lat: TOKYO.lat, lon: TOKYO.lon }];
    var currentIndex = 0;
    // 地点ごとの取得結果（judgeRange の戻り値）。未取得は undefined、取得失敗は 'error'
    var cardData = [];
    var cardEls = [];

    var displayEl = document.getElementById('display');
    var carouselEl = document.getElementById('carousel');
    var trackEl = document.getElementById('track');
    var dotsEl = document.getElementById('dots');
    var statusEl = document.getElementById('status');
    var dateSel = document.getElementById('date-select');
    var endDateSel = document.getElementById('end-date-select');
    var startSel = document.getElementById('start-select');
    var endSel = document.getElementById('end-select');
    var panelEl = document.getElementById('time-sheet');
    var timeCloseBtn = document.getElementById('time-close');
    var timeApplyBtn = document.getElementById('time-apply');
    var footerEl = document.getElementById('footer');
    var placeBtn = document.getElementById('place-btn');
    var timeBtn = document.getElementById('time-btn');
    var presetBtn = document.getElementById('preset-now');
    var preset6Btn = document.getElementById('preset-6h');
    var preset12Btn = document.getElementById('preset-12h');
    var preset24Btn = document.getElementById('preset-24h');
    var searchResultsEl = document.getElementById('search-results');
    var installBtn = document.getElementById('install-btn');
    var refreshBtn = document.getElementById('refresh-btn');
    var installSheet = document.getElementById('install-sheet');
    var installGuideEl = document.getElementById('install-guide');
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
      [dateSel, endDateSel].forEach(function (sel) {
        for (var i = 0; i < 7; i++) {
          var d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
          var opt = document.createElement('option');
          opt.value = fmtDate(d);
          opt.textContent = (i === 0 ? '今日 ' : '') + (d.getMonth() + 1) + '/' + d.getDate() + '（' + WEEK[d.getDay()] + '）';
          sel.appendChild(opt);
        }
      });
    })();

    // 時刻セレクト: 0〜23時。デフォルトは現在時刻〜+3時間（21時以降は翌日にまたぐ）
    (function initHours() {
      var nowDt = new Date();
      var nowH = nowDt.getHours();
      [startSel, endSel].forEach(function (sel) {
        for (var h = 0; h < 24; h++) {
          var opt = document.createElement('option');
          opt.value = String(h);
          opt.textContent = h + '時';
          sel.appendChild(opt);
        }
      });
      startSel.value = String(nowH);
      if (nowH + 3 <= 23) {
        endSel.value = String(nowH + 3);
      } else {
        endSel.value = String(nowH + 3 - 24);
        endDateSel.value = fmtDate(new Date(nowDt.getFullYear(), nowDt.getMonth(), nowDt.getDate() + 1));
      }
    })();

    // 保存済み地点の読み込み（壊れたデータは無視する）
    function loadSavedPlaces() {
      try {
        var raw = localStorage.getItem(STORAGE_KEY);
        if (raw === null) raw = localStorage.getItem(LEGACY_STORAGE_KEY); // 旧キーがあれば引き継ぐ
        var arr = JSON.parse(raw || '[]');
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

    var appliedRange = null; // initAppliedRange() で初期化する
    function initAppliedRange() {
      appliedRange = {
        startDate: dateSel.value, startHour: parseInt(startSel.value, 10),
        endDate: endDateSel.value, endHour: parseInt(endSel.value, 10)
      };
    }
    function rangeKey(dateStr, hour) { return dateStr + 'T' + pad(hour); }
    function dayLabelFor(dateStr) {
      var now = new Date();
      if (dateStr === fmtDate(now)) return '今日';
      if (dateStr === fmtDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))) return '明日';
      var parts = dateStr.split('-');
      var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      return (d.getMonth() + 1) + '/' + d.getDate() + '（' + WEEK[d.getDay()] + '）';
    }

    // 判定対象時間の表示文（全カード共通の補助情報）。例: 今日 21:00〜23:00 / 今日 22:00〜明日 1:00
    function rangeText() {
      var s = dayLabelFor(appliedRange.startDate) + ' ' + pad(appliedRange.startHour) + ':00〜';
      if (appliedRange.endDate !== appliedRange.startDate) s += dayLabelFor(appliedRange.endDate) + ' ';
      return s + pad(appliedRange.endHour) + ':00';
    }

    // 現在地は常にタブの一番左（places[0]）に固定し、ラベルでも現在地と分かるようにする
    function tabLabel(idx) {
      var p = places[idx];
      return idx === 0 && p.name !== '現在地' ? '現在地（' + p.name + '）' : p.name;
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

    /* ===== カルーセル ===== */

    var suppressTapUntil = 0; // スワイプ直後のタップ（クリック）を誤って拾わないため

    function buildCards() {
      trackEl.innerHTML = '';
      cardEls = places.map(function (p, idx) {
        var card = document.createElement('article');
        card.className = 'card';
        var place = document.createElement('p');
        place.className = 'card-place';
        var main = document.createElement('div');
        main.className = 'card-main';
        var verdict = document.createElement('h1');
        verdict.className = 'card-verdict';
        var range = document.createElement('p');
        range.className = 'card-range';
        var now = document.createElement('p');
        now.className = 'card-now';
        var temps = document.createElement('p');
        temps.className = 'card-temps';
        main.appendChild(verdict);
        main.appendChild(range);
        main.appendChild(now);
        main.appendChild(temps);
        card.appendChild(place);
        card.appendChild(main);
        card.addEventListener('click', function () {
          if (Date.now() < suppressTapUntil) return;
          if (idx !== currentIndex) switchTo(idx);
        });
        trackEl.appendChild(card);
        return { root: card, place: place, verdict: verdict, range: range, now: now, temps: temps };
      });
      cardData = places.map(function () { return undefined; });
      renderAllCards();
      updateTrack(false);
    }

    function renderCard(idx) {
      var els = cardEls[idx];
      if (!els) return;
      els.root.classList.toggle('active', idx === currentIndex);
      els.place.textContent = tabLabel(idx);
      els.range.textContent = rangeText();
      var d = cardData[idx];
      if (d === undefined) {
        els.verdict.textContent = '…';
        els.now.textContent = '';
        els.temps.textContent = '';
        return;
      }
      if (d === 'error' || d === null) {
        els.verdict.textContent = '―';
        els.now.textContent = '';
        els.temps.textContent = '';
        return;
      }
      els.verdict.textContent = d.rain ? '降る' : '降らない';
      // 現在気温は判定の下に第二の情報として出す。データが無ければ出さない
      if (typeof d.currentTemp === 'number') {
        els.now.textContent = '';
        var nowLabel = document.createElement('span');
        nowLabel.className = 'now-label';
        nowLabel.textContent = '現在の気温';
        var nowValue = document.createElement('span');
        nowValue.className = 'now-value';
        nowValue.textContent = Math.round(d.currentTemp) + '℃';
        els.now.appendChild(nowLabel);
        els.now.appendChild(nowValue);
      } else {
        els.now.textContent = '';
      }
      if (d.minTemp !== null && d.maxTemp !== null) {
        // 左＝最高（赤）、右＝最低（青）
        els.temps.textContent = '';
        var maxSpan = document.createElement('span');
        maxSpan.className = 'temp-max';
        maxSpan.textContent = '最高 ' + Math.round(d.maxTemp) + '℃';
        var minSpan = document.createElement('span');
        minSpan.className = 'temp-min';
        minSpan.textContent = '最低 ' + Math.round(d.minTemp) + '℃';
        els.temps.appendChild(maxSpan);
        els.temps.appendChild(document.createTextNode('　'));
        els.temps.appendChild(minSpan);
      } else {
        els.temps.textContent = '';
      }
    }

    function renderAllCards() {
      for (var i = 0; i < cardEls.length; i++) renderCard(i);
    }

    // 背景は中央（現在）の地点の判定に連動させる
    function updateBodyClass() {
      var d = cardData[currentIndex];
      if (d && d !== 'error' && d !== null) {
        document.body.className = d.rain ? 'rain' : 'clear';
      } else {
        document.body.className = 'unknown';
      }
    }

    // 現在のカードが中央に来るようトラックをスライドさせる
    function updateTrack(animate) {
      if (!cardEls.length) return;
      var w = carouselEl.clientWidth;
      var cardW = cardEls[0].root.offsetWidth;
      if (!w || !cardW) return;
      var x = (w - cardW) / 2 - currentIndex * (cardW + CARD_GAP);
      if (animate === false) {
        trackEl.style.transition = 'none';
        trackEl.style.transform = 'translateX(' + x + 'px)';
        void trackEl.offsetWidth;
        trackEl.style.transition = '';
      } else {
        trackEl.style.transform = 'translateX(' + x + 'px)';
      }
    }

    function switchTo(idx) {
      if (idx < 0 || idx >= places.length) return; // 端では止まる（ループしない）
      if (idx === currentIndex) return;
      currentIndex = idx;
      renderDots();
      renderAllCards();
      renderPlaceList();
      updateBodyClass();
      updateTrack(true);
    }

    function removePlace(idx) {
      if (idx < 1 || idx >= places.length) return; // 現在地は削除不可
      var wasCurrent = idx === currentIndex;
      places.splice(idx, 1);
      savePlaces();
      if (currentIndex > idx) currentIndex--;
      if (wasCurrent) currentIndex = 0;
      buildCards();
      renderDots();
      renderPlaceList();
      loadAll();
    }

    function sameCoord(a, b) {
      return Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;
    }

    // 検索で選んだ地点を追加する。登録済みなら追加せず切り替えだけ行う
    function isRegistered(p) {
      for (var i = 0; i < places.length; i++) {
        if (sameCoord(places[i], p)) return true;
      }
      return false;
    }

    // 検索結果から登録だけを行う（表示の切り替えは登録済み一覧のタップで行う。重複登録はしない）
    function registerPlace(p) {
      if (isRegistered(p)) return;
      places.push(p);
      savePlaces();
      buildCards();
      renderDots();
      renderPlaceList();
      loadAll();
    }

    // 直近の検索結果。状態（登録済みかどうか）は描画のたびに places と照合する
    var lastCandidates = [];
    var candidateMessage = null;
    function renderCandidates() {
      popupCandidatesEl.innerHTML = '';
      searchResultsEl.hidden = false;
      if (lastCandidates.length === 0) {
        var li0 = document.createElement('li');
        li0.className = 'candidate-empty';
        li0.textContent = candidateMessage || '該当する地点がありません';
        popupCandidatesEl.appendChild(li0);
        return;
      }
      lastCandidates.forEach(function (p) {
        var li = document.createElement('li');
        li.className = 'candidate-row';
        var nm = document.createElement('span');
        nm.className = 'candidate-name';
        nm.textContent = p.sub ? p.name + '（' + p.sub + '）' : p.name;
        li.appendChild(nm);
        if (isRegistered(p)) {
          var chip = document.createElement('span');
          chip.className = 'reg-chip';
          chip.textContent = '登録済み';
          li.appendChild(chip);
        } else {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'add-btn';
          btn.textContent = '＋追加';
          btn.addEventListener('click', function () {
            registerPlace(p);
            renderCandidates();
          });
          li.appendChild(btn);
        }
        popupCandidatesEl.appendChild(li);
      });
    }
    function clearCandidates() {
      lastCandidates = [];
      candidateMessage = null;
      popupCandidatesEl.innerHTML = '';
      searchResultsEl.hidden = true;
    }

    // 全地点の天気を並行取得し、各カードに表示する（時間指定は全カード共通）
    function loadAll() {
      statusEl.textContent = '';
      places.forEach(function (p, idx) {
        var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + p.lat +
          '&longitude=' + p.lon +
          '&hourly=precipitation_probability,precipitation,weather_code,temperature_2m' +
          '&timezone=auto&forecast_days=7';
        fetch(url)
          .then(function (r) { if (!r.ok) throw new Error('fetch failed'); return r.json(); })
          .then(function (json) {
            // 取得中に地点構成が変わっていたら結果を捨てる
            if (places[idx] !== p) return;
            var res = judgeRange(json, rangeKey(appliedRange.startDate, appliedRange.startHour), rangeKey(appliedRange.endDate, appliedRange.endHour), appliedRange.startDate);
            if (res) res.currentTemp = currentTempOf(json);
            cardData[idx] = res;
            renderCard(idx);
            if (idx === currentIndex) updateBodyClass();
          })
          .catch(function () {
            if (places[idx] !== p) return;
            cardData[idx] = 'error';
            renderCard(idx);
            if (idx === currentIndex) {
              updateBodyClass();
              statusEl.textContent = '天気を取得できませんでした';
            }
          });
      });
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
        loadAll();
        return;
      }
      navigator.geolocation.getCurrentPosition(
        function (pos) {
          places[0].lat = pos.coords.latitude;
          places[0].lon = pos.coords.longitude;
          reverseName(places[0].lat, places[0].lon).then(function (name) {
            places[0].name = name;
            renderCard(0);
            renderPlaceList();
            loadAll();
          });
        },
        function () {
          statusEl.textContent = '現在地を取得できませんでした';
          loadAll();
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
    function searchPlaces(inputEl) {
      var q = inputEl.value.trim();
      if (!q) return;
      var url = 'https://nominatim.openstreetmap.org/search?q=' + encodeURIComponent(q) +
        '&format=json&limit=5&accept-language=ja&addressdetails=1';
      fetch(url)
        .then(function (r) { return r.json(); })
        .then(function (results) {
          lastCandidates = [];
          var seen = {};
          (results || []).forEach(function (item) {
            var addr = item.address || {};
            var name = item.name || (item.display_name || '').split(',')[0];
            var parts = (item.display_name || '').split(',').map(function (p) { return p.trim(); });
            var region = addr.state || (parts.length >= 3 ? parts[1] : '') || addr.country || '';
            var key = name + '|' + region;
            if (!name || seen[key]) return;
            seen[key] = true;
            lastCandidates.push({
              name: name,
              sub: region,
              lat: parseFloat(item.lat),
              lon: parseFloat(item.lon)
            });
          });
          candidateMessage = lastCandidates.length === 0 ? '該当する地点がありません' : null;
          renderCandidates();
        })
        .catch(function () { statusEl.textContent = '場所を検索できませんでした'; });
    }

    // フッターはアイコン＋ラベル常時表示の4ボタン（地点／時間／更新／ホームに追加）。
    // メニューボタンは v1.8.0 で削除した

    // 時間シート（地点シートと共通デザインの下部シート）。
    // 編集は「確定」を押すまで反映しない。閉じると確定済みの値に戻る
    function syncSelectsFromApplied() {
      dateSel.value = appliedRange.startDate;
      startSel.value = String(appliedRange.startHour);
      endDateSel.value = appliedRange.endDate;
      endSel.value = String(appliedRange.endHour);
    }
    function openTimeSheet() {
      syncSelectsFromApplied();
      panelEl.hidden = false;
      timeBtn.setAttribute('aria-expanded', 'true');
    }
    function closeTimeSheet() {
      syncSelectsFromApplied();
      panelEl.hidden = true;
      timeBtn.setAttribute('aria-expanded', 'false');
    }
    function applyTime() {
      appliedRange = {
        startDate: dateSel.value, startHour: parseInt(startSel.value, 10),
        endDate: endDateSel.value, endHour: parseInt(endSel.value, 10)
      };
      panelEl.hidden = true;
      timeBtn.setAttribute('aria-expanded', 'false');
      renderAllCards();
      loadAll();
    }
    timeBtn.addEventListener('click', openTimeSheet);
    timeCloseBtn.addEventListener('click', closeTimeSheet);
    timeApplyBtn.addEventListener('click', applyTime);
    panelEl.addEventListener('click', function (e) { if (e.target === panelEl) closeTimeSheet(); });

    // クイック設定: 現在時刻から指定時間後までを即確定する（日付またぎ可）
    function applyQuick(hours) {
      var start = new Date();
      start.setMinutes(0, 0, 0);
      var end = new Date(start.getTime() + hours * 3600000);
      dateSel.value = fmtDate(start);
      startSel.value = String(start.getHours());
      endDateSel.value = fmtDate(end);
      endSel.value = String(end.getHours());
      applyTime();
    }
    presetBtn.addEventListener('click', function () { applyQuick(3); }); // 「現在時刻」は従来どおり+3時間
    preset6Btn.addEventListener('click', function () { applyQuick(6); });
    preset12Btn.addEventListener('click', function () { applyQuick(12); });
    preset24Btn.addEventListener('click', function () { applyQuick(24); });

    // ホーム画面に追加:
    // スマホでは端末に合わせた追加手順の案内シートを出す。
    // PC等でインストールプロンプトが使える場合のみそれを呼び出す。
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

    var ua = navigator.userAgent || '';
    var isIOS = /iPhone|iPad|iPod/.test(ua);
    var isAndroid = /Android/.test(ua);
    var isMobile = isIOS || isAndroid ||
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    // ホーム追加の手順は、番号＋アイコン付きのステップで端末ごとに表示する
    var ICON_SHARE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4"/><path d="M8 7l4-4 4 4"/><path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7"/></svg>';
    var ICON_DOTS = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>';
    var ICON_CHECK = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.5 2.5 4.5-5.5"/></svg>';
    var ICON_ADD = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8.5v7M8.5 12h7"/></svg>';
    function installSteps() {
      if (isIOS) {
        return [
          { icon: ICON_SHARE, text: 'ブラウザ下部の共有ボタンをタップ' },
          { icon: ICON_ADD, text: '「ホーム画面に追加」をタップ' },
          { icon: ICON_CHECK, text: '右上の「追加」をタップ' }
        ];
      }
      if (isAndroid) {
        return [
          { icon: ICON_DOTS, text: 'ブラウザ右上のメニューを開く' },
          { icon: ICON_ADD, text: '「ホーム画面に追加」（または「アプリをインストール」）をタップ' },
          { icon: ICON_CHECK, text: '「インストール」（または「追加」）をタップ' }
        ];
      }
      return [
        { icon: ICON_SHARE, text: 'ブラウザの共有メニューを開く' },
        { icon: ICON_ADD, text: '「ホーム画面に追加」を選ぶ' }
      ];
    }
    function renderInstallSteps() {
      installGuideEl.innerHTML = '';
      installSteps().forEach(function (step, i) {
        var li = document.createElement('li');
        li.className = 'install-step';
        var num = document.createElement('span');
        num.className = 'step-num';
        num.textContent = String(i + 1);
        li.appendChild(num);
        if (step.icon) {
          var ic = document.createElement('span');
          ic.className = 'step-icon';
          ic.innerHTML = step.icon;
          li.appendChild(ic);
        }
        var tx = document.createElement('span');
        tx.className = 'step-text';
        tx.textContent = step.text;
        li.appendChild(tx);
        installGuideEl.appendChild(li);
      });
    }
    installBtn.addEventListener('click', function () {
      if (!isMobile && deferredPrompt) {
        deferredPrompt.prompt();
        deferredPrompt.userChoice.then(function () { deferredPrompt = null; });
      } else {
        renderInstallSteps();
        installSheet.hidden = false;
      }
    });
    installCloseBtn.addEventListener('click', function () { installSheet.hidden = true; });
    installSheet.addEventListener('click', function (e) {
      if (e.target === installSheet) installSheet.hidden = true;
    });

    // シート内の地点一覧（先頭は現在地でバッジ付き・削除不可、登録地点にはゴミ箱アイコンを付ける）
    function renderPlaceList() {
      placeListEl.innerHTML = '';
      places.forEach(function (p, idx) {
        var li = document.createElement('li');
        li.className = 'place-row' + (idx === currentIndex ? ' active' : '') + (idx === 0 ? ' is-home' : '');
        if (idx === 0) {
          var badge = document.createElement('span');
          badge.className = 'place-badge';
          badge.innerHTML = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>現在地';
          li.appendChild(badge);
        }
        var label = document.createElement('span');
        label.className = 'place-row-name';
        label.textContent = idx === 0 ? p.name : tabLabel(idx);
        label.addEventListener('click', function () { switchTo(idx); });
        li.appendChild(label);
        if (idx === currentIndex) {
          var vb = document.createElement('span');
          vb.className = 'place-badge viewing';
          vb.textContent = '表示中';
          li.appendChild(vb);
        } else if (idx !== 0) {
          var rc = document.createElement('span');
          rc.className = 'reg-chip';
          rc.textContent = '登録済み';
          li.appendChild(rc);
        }
        if (idx !== 0) {
          var x = document.createElement('button');
          x.type = 'button';
          x.className = 'chip-x';
          x.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M6.5 7l1 13h9l1-13"/><path d="M10 11v6M14 11v6"/></svg>';
          x.setAttribute('aria-label', p.name + 'を削除');
          x.addEventListener('click', function () { removePlace(idx); });
          li.appendChild(x);
        }
        placeListEl.appendChild(li);
      });
    }

    // 地点設定ポップアップの開閉
    function openPopup() {
      clearCandidates();
      renderPlaceList();
      popupEl.hidden = false;
    }
    function closePopup() {
      popupEl.hidden = true;
      clearCandidates();
    }
    placeBtn.addEventListener('click', openPopup);
    popupCloseBtn.addEventListener('click', closePopup);
    popupEl.addEventListener('click', function (e) { if (e.target === popupEl) closePopup(); });
    popupSearchBtn.addEventListener('click', function () { searchPlaces(popupSearchInput); });
    popupSearchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') searchPlaces(popupSearchInput);
    });

    [dateSel, startSel, endDateSel, endSel].forEach(function (sel) {
      sel.addEventListener('change', function () {
        if (rangeKey(endDateSel.value, parseInt(endSel.value, 10)) < rangeKey(dateSel.value, parseInt(startSel.value, 10))) {
          endDateSel.value = dateSel.value;
          endSel.value = startSel.value;
        }
      });
    });

    // カルーセルの左右スワイプ／ドラッグで地点を切り替える（閾値50px、横移動が縦より大きい場合のみ）
    var swipeStart = null;
    function swipeBegin(x, y) { swipeStart = { x: x, y: y }; }
    function swipeFinish(x, y) {
      if (!swipeStart) return;
      var dx = x - swipeStart.x;
      var dy = y - swipeStart.y;
      swipeStart = null;
      if (Math.abs(dx) < 50 || Math.abs(dx) <= Math.abs(dy)) return;
      suppressTapUntil = Date.now() + 350;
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

    window.addEventListener('resize', function () { updateTrack(false); });

    if ('serviceWorker' in navigator) {
      var refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (refreshing) return;
        refreshing = true;
        location.reload();
      });
      navigator.serviceWorker.register('sw.js')
        .then(function (reg) { if (reg.update) reg.update(); })
        .catch(function () {});
    }

    initAppliedRange();

    // 保存済み地点を復元してから開始する（初期表示は常に現在地）
    places = places.concat(loadSavedPlaces());
    buildCards();
    renderDots();
    renderPlaceList();

    start();
  })();
}
