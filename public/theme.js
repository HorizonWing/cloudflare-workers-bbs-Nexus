/* 首屏主题初始化：避免深色模式闪烁（外置以满足 CSP script-src 'self'，不使用内联脚本） */
(function () {
  try {
    var t = localStorage.getItem('cfbbs-theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (e) {}
})();
