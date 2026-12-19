// キャッシュ名をユニークにするためにバージョンを付けます。ファイルを更新した際には、このバージョン番号を上げてください。
const CACHE_PREFIX = 'mocap-plus-cache-';
const CACHE_NAME = 'mocap-plus-cache-20261219-v3.4.0';
const LEGACY_CACHE_NAMES = ['mp-pwa-cache-20260501'];
const urlsToCache = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './css/settings.css',
  './js/settings.js',
  './js/analysis.js',
  './js/viewer.js',
  './js/csv-loader.js',
  './js/csv-worker.js',
  './js/vendor/papaparse.js',
  './js/vendor/three.min.js',
  './js/vendor/LineSegmentsGeometry.js',
  './js/vendor/LineMaterial.js',
  './js/vendor/LineSegments2.js',
  './js/vendor/OrbitControls.js',
  './js/vendor/hammer.min.js',
  './js/vendor/ui/auto-render.min.js',
  './js/vendor/ui/chart.umd.min.js',
  './js/vendor/ui/chartjs-plugin-annotation.min.js',
  './js/vendor/ui/chartjs-plugin-zoom.min.js',
  './js/vendor/ui/fonts/KaTeX_AMS-Regular.woff2',
  './js/vendor/ui/fonts/KaTeX_Caligraphic-Bold.woff2',
  './js/vendor/ui/fonts/KaTeX_Caligraphic-Regular.woff2',
  './js/vendor/ui/fonts/KaTeX_Fraktur-Bold.woff2',
  './js/vendor/ui/fonts/KaTeX_Fraktur-Regular.woff2',
  './js/vendor/ui/fonts/KaTeX_Main-Bold.woff2',
  './js/vendor/ui/fonts/KaTeX_Main-BoldItalic.woff2',
  './js/vendor/ui/fonts/KaTeX_Main-Italic.woff2',
  './js/vendor/ui/fonts/KaTeX_Main-Regular.woff2',
  './js/vendor/ui/fonts/KaTeX_Math-BoldItalic.woff2',
  './js/vendor/ui/fonts/KaTeX_Math-Italic.woff2',
  './js/vendor/ui/fonts/KaTeX_SansSerif-Bold.woff2',
  './js/vendor/ui/fonts/KaTeX_SansSerif-Italic.woff2',
  './js/vendor/ui/fonts/KaTeX_SansSerif-Regular.woff2',
  './js/vendor/ui/fonts/KaTeX_Script-Regular.woff2',
  './js/vendor/ui/fonts/KaTeX_Size1-Regular.woff2',
  './js/vendor/ui/fonts/KaTeX_Size2-Regular.woff2',
  './js/vendor/ui/fonts/KaTeX_Size3-Regular.woff2',
  './js/vendor/ui/fonts/KaTeX_Size4-Regular.woff2',
  './js/vendor/ui/fonts/KaTeX_Typewriter-Regular.woff2',
  './js/vendor/ui/html2canvas.min.js',
  './js/vendor/ui/jspdf.umd.min.js',
  './js/vendor/ui/katex.min.css',
  './js/vendor/ui/katex.min.js',
  './js/vendor/ui/tailwind-3.4.17.js',
  './img/3dviewer.png',
  './icons/newicon-192.png',
  './icons/newicon-512.png',
  './img/simpleForward.png',
  './img/simpleHopping.png',
  './img/complex.png',
  './img/simpleUpDown.png',
  './img/v-caputure2.png',
  './img/exp.png'
];

// Service Workerのインストール時に実行される
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => {
        console.log('Opened cache');
        // 更新時はHTTPキャッシュに残る旧版を引き継がない。
        return cache.addAll(urlsToCache.map(url => new Request(url, { cache: 'reload' })));
      })
      .then(() => {
        // 新しいService Workerをすぐに有効化する
        return self.skipWaiting();
      })
  );
});

// Service Workerが有効化されたときに実行される
self.addEventListener('activate', event => {
  let replacingOldVersion = false;
  event.waitUntil(
    caches.keys().then(cacheNames => {
      const isOldAppCache = name => name !== CACHE_NAME && (name.startsWith(CACHE_PREFIX) || LEGACY_CACHE_NAMES.includes(name));
      replacingOldVersion = cacheNames.some(isOldAppCache);
      return Promise.all(
        cacheNames.map(cacheName => {
          // 新しいキャッシュ名でなければ、古いキャッシュを削除する
          if (isOldAppCache(cacheName)) {
            console.log('Deleting old cache:', cacheName);
            return caches.delete(cacheName);
          }
        })
      );
    }).then(() => {
      // ページをすぐに制御下に置く
      return self.clients.claim();
    }).then(async () => {
      if (!replacingOldVersion) return;
      // Reload this app's open windows once when replacing a cached version.
      // Initial installation and subsequent activations do not reload them.
      const windows = await self.clients.matchAll({ type: 'window' });
      // 再読み込みの fetch は activate の完了を待つため、ここでは開始だけ行う。
      void Promise.allSettled(windows
        .filter(client => client.url.startsWith(self.registration.scope))
        .map(client => client.navigate(client.url)));
    })
  );
});

// リクエストがあった場合に実行される
self.addEventListener('fetch', event => {
  event.respondWith(
    caches.open(CACHE_NAME).then(cache => cache.match(event.request))
      .then(response => {
        // キャッシュにヒットすればそれを返す。なければネットワークから取得する。
        return response || fetch(event.request);
      })
  );
});
