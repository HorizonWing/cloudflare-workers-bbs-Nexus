/* Picks — progressive enhancement for 出海精选列表 / 详情（无依赖，无内联脚本） */
(function () {
  'use strict';

  /* ---------------------------------------------------------------- 列表：下拉自动提交 */

  document.querySelectorAll('[data-picks-autosubmit]').forEach(function (el) {
    el.addEventListener('change', function () {
      var form = el.closest('form');
      if (!form) return;
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else form.submit();
    });
  });

  /* ---------------------------------------------------------------- 详情：阅读进度 */

  var detail = document.querySelector('.picks-detail');
  if (!detail) return;

  var progressBar = detail.querySelector('[data-picks-progress] .picks-progress-bar');
  var progressFrame = 0;

  function syncProgress() {
    progressFrame = 0;
    if (!progressBar) return;
    var root = document.documentElement;
    var max = root.scrollHeight - window.innerHeight;
    var ratio = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    progressBar.style.width = (ratio * 100).toFixed(2) + '%';
  }

  function scheduleProgress() {
    if (progressFrame) return;
    progressFrame = window.requestAnimationFrame(syncProgress);
  }

  if (progressBar) {
    syncProgress();
    window.addEventListener('scroll', scheduleProgress, { passive: true });
    window.addEventListener('resize', scheduleProgress);
  }

  /* ---------------------------------------------------------------- 详情：正文字号 */

  var READER_KEY = 'nexus-picks-reader-size';
  var SIZES = ['sm', 'md', 'lg'];
  var sizeButtons = Array.prototype.slice.call(detail.querySelectorAll('[data-picks-font]'));
  var resetButton = detail.querySelector('[data-picks-font="reset"]');
  var sizeStatus = detail.querySelector('[data-picks-reader-status]');

  function readSize() {
    try {
      var saved = localStorage.getItem(READER_KEY);
      if (SIZES.indexOf(saved) !== -1) return saved;
    } catch (e) {}
    return 'md';
  }

  function applySize(size, persist) {
    if (SIZES.indexOf(size) === -1) size = 'md';
    detail.setAttribute('data-reader-size', size);
    sizeButtons.forEach(function (btn) {
      if (btn.getAttribute('data-picks-font') === 'reset') {
        btn.setAttribute('aria-pressed', size === 'md' ? 'true' : 'false');
      }
    });
    if (sizeStatus) {
      sizeStatus.textContent =
        size === 'sm' ? '当前字号：小' : size === 'lg' ? '当前字号：大' : '当前字号：标准';
    }
    if (persist) {
      try {
        localStorage.setItem(READER_KEY, size);
      } catch (e) {}
    }
  }

  var currentSize = readSize();
  applySize(currentSize, false);

  sizeButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var action = btn.getAttribute('data-picks-font');
      var index = SIZES.indexOf(currentSize);
      if (action === 'dec') index = Math.max(0, index - 1);
      else if (action === 'inc') index = Math.min(SIZES.length - 1, index + 1);
      else index = 1;
      currentSize = SIZES[index];
      applySize(currentSize, true);
    });
  });

  /* ---------------------------------------------------------------- 详情：复制链接 */

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {}
    ta.remove();
    return ok;
  }

  document.querySelectorAll('[data-picks-copy]').forEach(function (btn) {
    var label = btn.querySelector('[data-copy-text]');
    var original = label ? label.textContent : '复制链接';
    var timer = 0;
    btn.addEventListener('click', function () {
      var url = window.location.href;
      var done = function (ok) {
        if (label) label.textContent = ok ? '已复制' : '复制失败';
        window.clearTimeout(timer);
        timer = window.setTimeout(function () {
          if (label) label.textContent = original;
        }, 1800);
      };
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(url).then(function () {
          done(true);
        }).catch(function () {
          done(fallbackCopy(url));
        });
      } else {
        done(fallbackCopy(url));
      }
    });
  });

  /* ---------------------------------------------------------------- 详情：原帖原文按需加载 */

  // 原文不进 SSR HTML；首次展开折叠时从 /picks/:slug/original 取纯文本（textContent 写入，无注入面）。
  var originalBox = detail.querySelector('[data-picks-original]');
  if (originalBox && typeof window.fetch === 'function') {
    var originalSrc = originalBox.getAttribute('data-picks-original-src');
    var originalTarget = originalBox.querySelector('[data-picks-original-text]');
    var originalLoaded = false;
    originalBox.addEventListener('toggle', function () {
      if (!originalBox.open || originalLoaded || !originalSrc || !originalTarget) return;
      originalLoaded = true;
      window
        .fetch(originalSrc, { headers: { Accept: 'application/json' } })
        .then(function (res) {
          return res.ok ? res.json() : null;
        })
        .then(function (data) {
          if (!data || typeof data.text !== 'string' || !data.text.trim()) {
            originalLoaded = false;
            return;
          }
          originalTarget.textContent = data.text;
        })
        .catch(function () {
          originalLoaded = false;
        });
    });
  }

  /* ---------------------------------------------------------------- 详情：目录高亮 */

  var tocLinks = Array.prototype.slice.call(detail.querySelectorAll('.picks-toc-link'));
  var headings = Array.prototype.slice.call(detail.querySelectorAll('.picks-prose h2[id], .picks-prose h3[id]'));

  function setActive(id) {
    tocLinks.forEach(function (link) {
      var active = link.getAttribute('href') === '#' + id;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  }

  if (headings.length && tocLinks.length) {
    if (typeof IntersectionObserver === 'function') {
      var visible = Object.create(null);
      var observer = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            visible[entry.target.id] = entry.isIntersecting;
          });
          var current = headings.filter(function (h) {
            return visible[h.id];
          })[0];
          if (current) setActive(current.id);
        },
        { rootMargin: '-96px 0px -68% 0px', threshold: 0 }
      );
      headings.forEach(function (h) {
        observer.observe(h);
      });
    }
  }

  document.querySelectorAll('.picks-mobile-toc a').forEach(function (link) {
    link.addEventListener('click', function () {
      var box = link.closest('details');
      if (box) window.setTimeout(function () { box.open = false; }, 160);
    });
  });
})();
