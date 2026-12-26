'use strict';

var CACHE_NAME = 'furuka-furanai-v1.6.1-v14';
var ASSETS = [
  './',
  './index.html',
  './style.css?v=14',
  './app.js?v=14',
  './manifest.webmanifest',
  './icon.svg',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) { return cache.addAll(ASSETS); })
  );
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE_NAME) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  // 天気・地名APIはキャッシュせず常にネットワーク
  if (url.hostname.indexOf('open-meteo.com') !== -1 || url.hostname.indexOf('bigdatacloud.net') !== -1) {
    e.respondWith(fetch(e.request));
    return;
  }
  e.respondWith(
    caches.match(e.request, { ignoreSearch: false }).then(function (cached) {
      return cached || fetch(e.request);
    })
  );
});
