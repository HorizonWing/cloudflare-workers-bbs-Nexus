/* cf-bbs — progressive enhancement (no dependencies) */
(function () {
  'use strict';

  var root = document.documentElement;

  /* ---------------------------------------------------------------- utils */

  function csrf() {
    var m = document.cookie.match(/(?:^|;\s*)bbs_csrf=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function toast(message, type) {
    if (!message) return;
    var el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' toast-error' : '');
    el.textContent = message;
    document.body.appendChild(el);
    requestAnimationFrame(function () {
      el.classList.add('is-visible');
    });
    setTimeout(function () {
      el.classList.remove('is-visible');
      setTimeout(function () {
        el.remove();
      }, 220);
    }, 2200);
  }

  function postForm(form, extraHeaders) {
    var body = new FormData(form);
    var headers = Object.assign(
      { accept: 'application/json', 'x-csrf-token': csrf() },
      extraHeaders || {},
    );
    return fetch(form.action, { method: 'POST', body: body, headers: headers, credentials: 'same-origin' });
  }

  /* ---------------------------------------------------------------- theme */

  function applyTheme(mode) {
    if (mode === 'light' || mode === 'dark') {
      root.setAttribute('data-theme', mode);
    } else {
      root.removeAttribute('data-theme');
    }
    var meta = document.querySelector('meta[name="theme-color"]:not([media])');
    if (meta) {
      var dark = mode === 'dark' || (mode === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
      meta.setAttribute('content', dark ? '#121110' : '#faf9f5');
    }
  }

  function currentTheme() {
    try {
      var v = localStorage.getItem('cfbbs-theme');
      return v === 'light' || v === 'dark' ? v : 'system';
    } catch (e) {
      return 'system';
    }
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-theme-toggle]');
    if (!btn) return;
    e.preventDefault();
    var order = ['system', 'light', 'dark'];
    var next = order[(order.indexOf(currentTheme()) + 1) % order.length];
    try {
      if (next === 'system') localStorage.removeItem('cfbbs-theme');
      else localStorage.setItem('cfbbs-theme', next);
    } catch (err) {}
    applyTheme(next);
    // 标签由服务端按当前语言渲染，避免英文界面弹出中文提示
    var labels = (btn.getAttribute('data-theme-labels') || '').split('|');
    var label = labels[{ system: 0, light: 1, dark: 2 }[next]] || next;
    toast(label);
  });

  /* ---------------------------------------------------------------- mobile nav */

  document.addEventListener('click', function (e) {
    var toggle = e.target.closest('[data-nav-toggle]');
    if (!toggle) return;
    var menu = document.getElementById('mobileMenu');
    if (!menu) return;
    var open = menu.hasAttribute('hidden');
    if (open) menu.removeAttribute('hidden');
    else menu.setAttribute('hidden', '');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  /* ---------------------------------------------------------------- dropdowns */

  document.addEventListener('click', function (e) {
    document.querySelectorAll('details.dropdown[open], details.report-menu[open]').forEach(function (d) {
      if (!d.contains(e.target)) d.removeAttribute('open');
    });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      document.querySelectorAll('details[open]').forEach(function (d) {
        d.removeAttribute('open');
      });
    }
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
      var input = document.querySelector('.header-search input, .mobile-search input, .search-big input');
      if (input) {
        e.preventDefault();
        input.focus();
      }
    }
  });

  /* ---------------------------------------------------------------- 发帖：可见性 chips 选中态 */

  // 服务端渲染的 .is-active 是静态类，改选后不会消失；这里把它对齐到 checked，
  // 不依赖 :has() 也能保证同一时刻只有一个高亮。
  function syncVisChips(root) {
    var scope = root || document;
    scope.querySelectorAll('.vis-chips').forEach(function (group) {
      group.querySelectorAll('.vis-chip, .vis-inherit').forEach(function (label) {
        var input = label.querySelector('input[type="radio"]');
        label.classList.toggle('is-active', Boolean(input && input.checked));
      });
    });
  }

  document.addEventListener('change', function (e) {
    var target = e.target;
    if (!target || target.type !== 'radio') return;
    var group = target.closest('.vis-chips');
    if (group) syncVisChips(group.parentNode);
  });

  // 浏览器回退/刷新恢复表单状态时，checked 可能与服务端渲染的 is-active 不一致，进页面先对一次。
  var composeVisChips = document.querySelector('.compose-form .vis-chips');
  if (composeVisChips) syncVisChips(composeVisChips.parentNode);

  /* ---------------------------------------------------------------- 发帖：板块切换联动可见性 */

  // 板块默认可见性写在 option 的 data-visibility 上；换板块时把 chips 预选到该档位。
  // 目标档位不在当前可选集合里时保持用户已选值，交给服务端收敛。
  var composeCategory = document.getElementById('category');
  if (composeCategory) {
    composeCategory.addEventListener('change', function () {
      var opt = composeCategory.options[composeCategory.selectedIndex];
      var wanted = opt && opt.getAttribute('data-visibility');
      if (!wanted) return;
      var chips = document.querySelectorAll('input[name="visibility"][id^="new-vis-"]');
      chips.forEach(function (input) { if (input.value === wanted) input.checked = true; });
      // 程序化改 checked 不触发 change，高亮要手动同步
      syncVisChips();
    });
  }

  /* ---------------------------------------------------------------- 后台：板块弹窗 */

  // 新增与编辑共用同一份表单：打开时按行数据填充，无 JS 时链接自带 ?new=1 / ?edit=id 走服务端渲染。
  var catDialog = document.getElementById('catDialog');

  function fillCatDialog(cat) {
    if (!catDialog) return;
    var form = catDialog.querySelector('form.modal-form');
    if (!form) return;
    var editing = Boolean(cat && cat.id);
    form.action = editing ? '/admin/categories/' + cat.id : '/admin/categories';

    var titleEl = catDialog.querySelector('[data-modal-title]');
    var dialogLabel = editing
      ? catDialog.getAttribute('data-edit-label')
      : catDialog.getAttribute('data-new-label');
    if (titleEl) titleEl.textContent = dialogLabel;
    if (dialogLabel) catDialog.setAttribute('aria-label', dialogLabel);
    var submit = catDialog.querySelector('[data-modal-submit]');
    if (submit) {
      submit.textContent = editing
        ? catDialog.getAttribute('data-save-label')
        : catDialog.getAttribute('data-create-label');
    }

    ['name', 'name_en', 'slug', 'position', 'description', 'description_en'].forEach(function (key) {
      var el = form.elements[key];
      if (!el) return;
      var value = cat ? cat[key] : '';
      el.value = value === undefined || value === null ? '' : value;
    });
    if (form.elements.icon) form.elements.icon.value = (cat && cat.icon) || 'chat';
    if (form.elements.color) {
      form.elements.color.value = cat && /^#[0-9a-f]{6}$/i.test(cat.color) ? cat.color : '#cc785c';
    }
    if (form.elements.visibility) form.elements.visibility.value = (cat && cat.visibility) || 'public';
  }

  function openCatDialog(cat) {
    if (!catDialog) return;
    // 收起行内菜单，否则它会浮在遮罩上方
    document.querySelectorAll('details.dropdown[open]').forEach(function (d) {
      d.removeAttribute('open');
    });
    fillCatDialog(cat);
    if (typeof catDialog.showModal === 'function') catDialog.showModal();
    else catDialog.setAttribute('open', '');
    // 别让焦点落在右上角的关闭按钮上：直接进第一个输入框
    var first = catDialog.querySelector('.modal-body .input');
    if (first) first.focus();
  }

  document.addEventListener('click', function (e) {
    var trigger = e.target.closest('[data-dialog="catDialog"]');
    if (!trigger || !catDialog) return;
    e.preventDefault();
    var cat = null;
    var raw = trigger.getAttribute('data-cat');
    if (raw) {
      try {
        cat = JSON.parse(raw);
      } catch (err) {
        cat = null;
      }
    }
    openCatDialog(cat);
  });

  document.addEventListener('click', function (e) {
    if (!catDialog || !catDialog.contains(e.target)) return;
    if (!e.target.closest('[data-dialog-close]')) return;
    e.preventDefault();
    catDialog.close();
  });

  if (catDialog) {
    // 点击遮罩（dialog 自身区域）关闭
    catDialog.addEventListener('click', function (e) {
      if (e.target === catDialog) catDialog.close();
    });
    // 关闭后复位，避免下次打开残留上一次编辑的值
    catDialog.addEventListener('close', function () {
      fillCatDialog(null);
    });
    // 服务端已渲染 open（?new=1 / ?edit=id）时，升级为模态以拿到焦点陷阱与 Esc
    if (catDialog.hasAttribute('open') && typeof catDialog.showModal === 'function') {
      catDialog.removeAttribute('open');
      catDialog.showModal();
      var first = catDialog.querySelector('.modal-body .input, .modal-body .select');
      if (first) first.focus();
    }
  }

  /* ---------------------------------------------------------------- likes */

  document.addEventListener('submit', function (e) {
    var form = e.target.closest('form.like-form');
    if (!form || !window.fetch) return;
    e.preventDefault();
    postForm(form)
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        if (!data.ok) {
          if (data.error === 'unauthorized') location.href = '/login';
          return;
        }
        form.classList.toggle('is-liked', data.liked);
        var count = form.querySelector('.like-count');
        if (count) count.textContent = data.count;
      })
      .catch(function () {});
  });

  /* ---------------------------------------------------------------- bookmark */

  document.addEventListener('submit', function (e) {
    var form = e.target.closest('form[data-bookmark]');
    if (!form || !window.fetch) return;
    e.preventDefault();
    postForm(form)
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        if (!data.ok) return;
        form.classList.toggle('is-active', data.bookmarked);
        var label = form.querySelector('.bookmark-label');
        if (label) {
          label.textContent = data.bookmarked
            ? label.getAttribute('data-on') || '已收藏'
            : label.getAttribute('data-off') || '收藏';
        }
      })
      .catch(function () {});
  });

  /* ---------------------------------------------------------------- follow */

  document.addEventListener('submit', function (e) {
    var form = e.target.closest('form[data-follow], form[data-follow-category]');
    if (!form || !window.fetch) return;
    e.preventDefault();
    postForm(form)
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        if (!data.ok) return;
        form.classList.toggle('is-active', data.following);
        var label = form.querySelector('.follow-label');
        if (label) {
          label.textContent = data.following
            ? label.getAttribute('data-on') || '已关注'
            : label.getAttribute('data-off') || '关注';
        }
        var msg = form.getAttribute(data.following ? 'data-toast-on' : 'data-toast-off');
        if (msg) toast(msg, 'ok');
      })
      .catch(function () {});
  });

  /* ---------------------------------------------------------------- profile preview */

  // 设置页资料编辑：边改边看，避免保存后才发现排版不对
  var pp = document.querySelector('[data-profile-preview]');
  if (pp) {
    var ppName = document.getElementById('display_name');
    var ppBio = document.getElementById('bio');
    var ppAvatar = document.getElementById('avatar_url');
    var ppLocation = document.getElementById('location');
    var ppWebsite = document.getElementById('website');
    var ppNameOut = pp.querySelector('[data-pp-name]');
    var ppBioOut = pp.querySelector('[data-pp-bio]');
    var ppAvatarWrap = pp.querySelector('[data-pp-avatar]');
    var ppLocOut = pp.querySelector('[data-pp-location]');
    var ppWebOut = pp.querySelector('[data-pp-website]');
    var noBio = ppBioOut ? ppBioOut.getAttribute('data-fallback') || ppBioOut.textContent : '';

    var syncPreview = function () {
      if (ppName && ppNameOut) ppNameOut.textContent = ppName.value.trim() || ppNameOut.textContent;
      if (ppBio && ppBioOut) ppBioOut.textContent = ppBio.value.trim() || noBio;

      if (ppAvatar && ppAvatarWrap) {
        var url = ppAvatar.value.trim();
        if (/^(https?:\/\/|\/)/i.test(url)) {
          var img = ppAvatarWrap.querySelector('img');
          if (!img) {
            img = document.createElement('img');
            img.className = 'pp-avatar-img';
            img.width = 64;
            img.height = 64;
            img.loading = 'lazy';
            img.alt = '';
            ppAvatarWrap.innerHTML = '';
            ppAvatarWrap.appendChild(img);
          }
          if (img.getAttribute('src') !== url) img.src = url;
        } else if (url === '') {
          // 清空头像地址时保留一个占位圆，不闪成破图
          var letter = ppAvatarWrap.querySelector('.avatar-letter');
          if (!letter) {
            var name = (ppName && ppName.value.trim()) || '?';
            var span = document.createElement('span');
            span.className = 'avatar avatar-letter pp-avatar-img';
            span.textContent = Array.from(name)[0].toUpperCase();
            ppAvatarWrap.innerHTML = '';
            ppAvatarWrap.appendChild(span);
          }
        }
      }

      if (ppLocation && ppLocOut) {
        ppLocOut.textContent = ppLocation.value.trim();
        ppLocOut.hidden = !ppLocation.value.trim();
      }
      if (ppWebsite && ppWebOut) {
        var site = ppWebsite.value.trim();
        ppWebOut.hidden = !site;
        if (site) {
          ppWebOut.setAttribute('href', site);
          ppWebOut.textContent = site.replace(/^https?:\/\//, '');
        }
      }
    };

    [ppName, ppBio, ppAvatar, ppLocation, ppWebsite].forEach(function (el) {
      if (el) el.addEventListener('input', syncPreview);
    });
    syncPreview();
  }

  /* ---------------------------------------------------------------- bulk select */
  // 收藏页 / 关注 tab 的多选：全选、计数、未选中时不做无效提交
  document.querySelectorAll('form[data-bulk-form]').forEach(function (form) {
    var all = form.querySelector('[data-bulk-all]');
    var boxes = Array.prototype.slice.call(form.querySelectorAll('input[name="ids"]'));
    var countEl = form.querySelector('[data-bulk-count]');

    var tpl = countEl ? countEl.getAttribute('data-template') || '' : '';

    var selected = function () {
      return boxes.filter(function (b) {
        return b.checked;
      });
    };

    var refresh = function () {
      var n = selected().length;
      if (countEl) countEl.textContent = n ? tpl.replace('{count}', String(n)) : '';
      // 通知页「删除」是表单默认 action，选中才可用；「标为已读」等其它带 data-bulk-submit 的按钮同理
      form.querySelectorAll('[data-bulk-submit]').forEach(function (btn) {
        btn.disabled = n === 0;
      });
      if (all) {
        all.checked = n > 0 && n === boxes.length;
        all.indeterminate = n > 0 && n < boxes.length;
      }
    };

    if (all) {
      all.addEventListener('change', function () {
        boxes.forEach(function (b) {
          b.checked = all.checked;
        });
        refresh();
      });
    }
    boxes.forEach(function (b) {
      b.addEventListener('change', refresh);
    });

    form.addEventListener('submit', function (e) {
      // 行内单独操作的按钮（带 name 的 submitter）不需要选中项，别拦它
      var submitter = e.submitter;
      if (submitter && !submitter.hasAttribute('data-bulk-submit') && submitter.name) return;
      if (!selected().length) {
        e.preventDefault();
        toast(form.getAttribute('data-bulk-empty') || 'Select at least one item first', 'error');
      }
    });

    refresh();
  });

  /* ---------------------------------------------------------------- reactions */

  // 表情反应：AJAX 切换后重绘整条反应栏，避免本地状态与服务端不一致
  function renderReactions(bar, list) {
    const postId = bar.getAttribute('data-reaction-bar');
    const all = ['👍', '❤️', '😂', '🎉', '👀'];
    const active = new Set(list.map((r) => r.emoji));
    const esc = function (v) {
      return String(v).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    };

    let html = list
      .map(function (r) {
        return (
          '<form class="reaction-form" method="post" action="/api/reaction" data-reaction="' + postId + '">' +
          '<input type="hidden" name="id" value="' + postId + '">' +
          '<input type="hidden" name="emoji" value="' + esc(r.emoji) + '">' +
          '<button class="reaction-chip ' + (r.mine ? 'is-mine' : '') + '" type="submit"' +
          ' aria-label="' + esc(r.emoji) + ' ' + r.count + '" aria-pressed="' + (r.mine ? 'true' : 'false') + '">' +
          '<span class="reaction-emoji">' + esc(r.emoji) + '</span>' +
          '<span class="reaction-count">' + r.count + '</span></button></form>'
        );
      })
      .join('');

    const missing = all.filter(function (e) {
      return !active.has(e);
    });
    if (missing.length) {
      html +=
        '<button class="reaction-chip reaction-more" type="button" data-reaction-more aria-label="more">＋</button>' +
        '<div class="reaction-picker" hidden data-reaction-picker>' +
        missing
          .map(function (e) {
            return (
              '<form class="reaction-form" method="post" action="/api/reaction" data-reaction="' + postId + '">' +
              '<input type="hidden" name="id" value="' + postId + '">' +
              '<input type="hidden" name="emoji" value="' + esc(e) + '">' +
              '<button class="reaction-chip is-add" type="submit" aria-label="' + esc(e) + '">' +
              '<span class="reaction-emoji">' + esc(e) + '</span></button></form>'
            );
          })
          .join('') +
        '</div>';
    }
    bar.innerHTML = html;
  }

  document.addEventListener('submit', function (e) {
    var form = e.target.closest('form[data-reaction]');
    if (!form || !window.fetch) return;
    e.preventDefault();
    postForm(form)
      .then(function (r) {
        return r.json();
      })
      .then(function (data) {
        if (!data.ok) {
          if (data.error === 'unauthorized') location.href = '/login';
          return;
        }
        var bar = form.closest('[data-reaction-bar]');
        if (bar) {
          var emoji = form.querySelector('input[name="emoji"]').value;
          renderReactions(bar, data.summary || []);
          // 重绘后原按钮已不存在，把焦点放到同一个表情（若仍在）或「＋」上
          var next =
            [...bar.querySelectorAll('form[data-reaction]')].find(function (f) {
              return f.querySelector('input[name="emoji"]').value === emoji;
            }) || bar.querySelector('[data-reaction-more]');
          if (next) next.querySelector('button').focus();
        }
      })
      .catch(function () {});
  });

  // 展开 / 收起表情选择器
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-reaction-more]');
    if (!btn) return;
    var bar = btn.closest('[data-reaction-bar]');
    var picker = bar ? bar.querySelector('[data-reaction-picker]') : null;
    if (!picker) return;
    e.preventDefault();
    picker.hidden = !picker.hidden;
  });

  /* ---------------------------------------------------------------- confirm */

  document.addEventListener('submit', function (e) {
    var form = e.target.closest('form[data-confirm]');
    if (!form) return;
    if (!window.confirm(form.getAttribute('data-confirm'))) e.preventDefault();
  });

  /* ---------------------------------------------------------------- copy floor link */

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-copy-link]');
    if (!btn) return;
    e.preventDefault();
    var url = btn.getAttribute('data-copy-link');
    var okMsg = btn.getAttribute('data-copied-label') || 'Link copied';
    var failMsg = btn.getAttribute('data-failed-label') || 'Copy failed';

    var done = function (ok) {
      if (ok) toast(okMsg);
      else toast(failMsg, 'error');
    };

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(url).then(
        function () {
          done(true);
        },
        function () {
          done(false);
        },
      );
      return;
    }
    // 非安全上下文（http 局域网）下 clipboard 不可用，退回 selection 方案
    try {
      var ta = document.createElement('textarea');
      ta.value = url;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      done(ok);
    } catch (err) {
      done(false);
    }
  });

  /* ---------------------------------------------------------------- share */

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-share]');
    if (!btn) return;
    var url = btn.getAttribute('data-share');
    if (navigator.share) {
      navigator.share({ url: url }).catch(function () {});
      return;
    }
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(
        function () {
          toast('链接已复制 / Link copied');
        },
        function () {},
      );
    }
  });

  /* ---------------------------------------------------------------- composer */

  function updateCounter(el) {
    var target = document.querySelector('[data-counter-for="' + el.id + '"]');
    if (!target) return;
    var max = el.getAttribute('maxlength') || '20000';
    target.textContent = el.value.length + ' / ' + max;
  }

  document.querySelectorAll('textarea[maxlength]').forEach(function (el) {
    updateCounter(el);
    el.addEventListener('input', function () {
      updateCounter(el);
    });
  });

  // 引用回复
  var replyBox = document.getElementById('replyContent');
  var quoteBar = document.getElementById('quoteBar');
  var quoteText = document.getElementById('quoteText');
  var replyToInput = document.getElementById('replyToInput');

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-quote-post]');
    if (!btn || !replyBox) return;
    e.preventDefault();
    var user = btn.getAttribute('data-quote-user');
    var postId = btn.getAttribute('data-quote-post');
    var href = btn.getAttribute('data-quote-href') || '';
    var floor = btn.getAttribute('data-quote-floor') || '';
    // 带上楼层链接，读的人能直接跳回被引用的那一楼
    var header = '> @' + user + (href ? ' ([#' + floor + '](' + href + '))' : '') + ' \n\n';
    replyBox.value = header + replyBox.value;
    if (replyToInput) replyToInput.value = postId;
    if (quoteBar && quoteText) {
      quoteText.textContent = quoteText.getAttribute('data-tpl')
        ? quoteText.getAttribute('data-tpl').replace('{user}', user)
        : '正在回复 @' + user;
      quoteBar.removeAttribute('hidden');
    }
    replyBox.focus();
    replyBox.setSelectionRange(replyBox.value.length, replyBox.value.length);
    updateCounter(replyBox);
    var form = document.getElementById('replyForm');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  document.addEventListener('click', function (e) {
    if (!e.target.closest('[data-quote-clear]')) return;
    if (quoteBar) quoteBar.setAttribute('hidden', '');
    if (replyToInput) replyToInput.value = '';
  });

  if (replyBox) {
    replyBox.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        var form = document.getElementById('replyForm');
        if (form) form.requestSubmit();
      }
    });
  }

  /* ---------------------------------------------------------------- @mention autocomplete */

  (function mentionAutocomplete() {
    var pop = document.getElementById('mentionPop');
    if (!pop) return;

    // 补全只在能发内容的编辑框上启用：发帖、编辑、主题回复
    var areas = [document.getElementById('content'), document.getElementById('editContent'), document.getElementById('replyContent')]
      .filter(Boolean);
    if (!areas.length) return;

    var state = { el: null, start: -1, items: [], index: 0, timer: null, seq: 0 };

    var close = function () {
      pop.setAttribute('hidden', '');
      pop.innerHTML = '';
      state.items = [];
      state.index = 0;
      state.start = -1;
      if (state.el) state.el.removeAttribute('aria-activedescendant');
    };

    var place = function (el) {
      // fixed 定位：用视口坐标，滚动 / 页面缩放都不会漂移。
      // 下面空间不够时翻到输入框上方。
      var rect = el.getBoundingClientRect();
      var h = pop.offsetHeight || 220;
      var below = rect.bottom + 4;
      var above = rect.top - h - 4;
      pop.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 330)) + 'px';
      pop.style.top = (below + h < window.innerHeight || above < 8 ? below : above) + 'px';
      pop.style.minWidth = Math.min(Math.max(rect.width, 200), 320) + 'px';
    };

    /** 只允许 http(s) 或站内路径，避免把 javascript:/data: 之类塞进 img src */
    var safeImg = function (u) {
      return typeof u === 'string' && /^(https?:\/\/|\/)/i.test(u) ? u.replace(/"/g, '&quot;') : '';
    };

    var escapeHtml = function (s) {
      return String(s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    };

    var render = function () {
      if (!state.items.length) return close();
      pop.innerHTML = state.items
        .map(function (u, i) {
          var name = u.display_name || u.username;
          var initial = Array.from(name.trim())[0] || '?';
          var avUrl = safeImg(u.avatar_url);
          var av = avUrl
            ? '<img src="' + avUrl + '" alt="" width="22" height="22" loading="lazy" />'
            : '<span class="mention-avatar-letter">' + initial.toUpperCase() + '</span>';
          return (
            '<button type="button" class="mention-option ' +
            (i === state.index ? 'is-active' : '') +
            '" role="option" data-i="' +
            i +
            '" aria-selected="' +
            (i === state.index) +
            '">' +
            av +
            '<span class="mention-name">' + escapeHtml(name) + '</span>' +
            '<span class="mention-handle">@' + escapeHtml(u.username) + '</span>' +
            '</button>'
          );
        })
        .join('');
      if (state.el) place(state.el);
      pop.removeAttribute('hidden');
      // 让屏幕阅读器知道当前高亮的是哪一项
      var active = pop.querySelector('.mention-option.is-active');
      if (active) active.id = 'mention-opt-' + state.index;
      if (state.el) {
        if (active) state.el.setAttribute('aria-activedescendant', active.id);
        else state.el.removeAttribute('aria-activedescendant');
      }
    };

    /** 从光标往前找最近的 @，返回 {start, term}；不在提及上下文返回 null */
    var contextAt = function (el) {
      var pos = el.selectionStart;
      if (pos == null) return null;
      var before = el.value.slice(0, pos);
      var m = before.match(/(^|[\s(（,，[>])@([\p{L}\p{N}_]{0,20})$/u);
      if (!m) return null;
      return { start: pos - m[2].length - 1, term: m[2] };
    };

    var insert = function (username) {
      var el = state.el;
      if (!el || state.start < 0) return;
      var pos = el.selectionStart;
      var before = el.value.slice(0, state.start);
      var after = el.value.slice(pos);
      var text = '@' + username + ' ';
      el.value = before + text + after;
      var caret = before.length + text.length;
      el.setSelectionRange(caret, caret);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      close();
      el.focus();
    };

    var query = function (el, term) {
      var seq = ++state.seq;
      fetch('/api/users/suggest?q=' + encodeURIComponent(term), {
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      })
        .then(function (r) {
          return r.json();
        })
        .then(function (data) {
          // 迟到的响应不能覆盖更新的输入
          if (seq !== state.seq) return;
          if (!data.ok || !data.users || !data.users.length) return close();
          state.items = data.users;
          state.index = 0;
          render();
        })
        .catch(function () {});
    };

    var onInput = function (el) {
      var ctx = contextAt(el);
      if (!ctx) return close();
      state.el = el;
      state.start = ctx.start;
      if (state.timer) clearTimeout(state.timer);
      // 刚打出 @ 时不发请求，等有字符再查，减少无谓调用
      if (!ctx.term) {
        pop.setAttribute('hidden', '');
        return;
      }
      state.timer = setTimeout(function () {
        query(el, ctx.term);
      }, 120);
    };

    var onKey = function (e) {
      if (pop.hasAttribute('hidden') || !state.items.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        var n = state.items.length;
        state.index = (state.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        render();
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insert(state.items[state.index].username);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };

    areas.forEach(function (el) {
      el.addEventListener('input', function () {
        onInput(el);
      });
      el.addEventListener('keydown', onKey);
      el.addEventListener('blur', function () {
        // 点候选项时先触发 blur，延迟关闭让 click 先落地
        setTimeout(close, 150);
      });
      el.addEventListener('scroll', function () {
        if (!pop.hasAttribute('hidden')) place(el);
      });
    });

    // fixed 定位是相对视口的：页面滚动或窗口变化时要重新贴住输入框
    var reposition = function () {
      if (!pop.hasAttribute('hidden') && state.el) place(state.el);
    };
    window.addEventListener('scroll', reposition, { passive: true });
    window.addEventListener('resize', reposition);

    pop.addEventListener('mousedown', function (e) {
      // 阻止输入框失焦，否则点击还没生效弹出层就关了
      e.preventDefault();
    });
    pop.addEventListener('click', function (e) {
      var btn = e.target.closest('.mention-option');
      if (!btn) return;
      var item = state.items[Number(btn.getAttribute('data-i'))];
      if (item) insert(item.username);
    });
  })();

  /* ---------------------------------------------------------------- markdown toolbar */

  /**
   * 在选区两侧插入标记，并把光标放在「用户接下来要打字的地方」：
   *   - 有选中文字：包住它，之后选中这段（方便继续替换）
   *   - 没有选中：把光标塞进两个标记之间
   */
  function wrapSelection(el, before, after) {
    var start = el.selectionStart;
    var end = el.selectionEnd;
    var selected = el.value.slice(start, end);
    el.value = el.value.slice(0, start) + before + selected + after + el.value.slice(end);
    var caret = start + before.length;
    el.selectionStart = caret;
    el.selectionEnd = caret + selected.length;
    el.dispatchEvent(new Event('input'));
    el.focus();
  }

  /** 按行前缀插入（列表 / 引用）：逐行加前缀，光标落到最后一行末尾 */
  function prefixLines(el, prefix) {
    var start = el.selectionStart;
    var end = el.selectionEnd;
    var head = el.value.slice(0, start);
    var body = el.value.slice(start, end) || '';
    var tail = el.value.slice(end);
    // 从行首开始加前缀，避免插在行中间
    var lineStart = head.lastIndexOf('\n') + 1;
    var before = el.value.slice(0, lineStart);
    var target = el.value.slice(lineStart, end) || '';
    var lines = target.split('\n');
    var out = lines
      .map(function (line, i) {
        // 有序列表按 1. 2. 3. 编号，其余用固定前缀
        return (prefix === '1. ' ? i + 1 + '. ' : prefix) + line;
      })
      .join('\n');
    el.value = before + out + tail;
    var caret = (before + out).length;
    el.selectionStart = caret;
    el.selectionEnd = caret;
    el.dispatchEvent(new Event('input'));
    el.focus();
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-markdown]');
    if (!btn) return;
    var el = btn.closest('form') ? btn.closest('form').querySelector('textarea') : document.getElementById('content');
    if (!el) return;
    e.preventDefault();
    var kind = btn.getAttribute('data-markdown');
    var start = el.selectionStart;
    var end = el.selectionEnd;
    var selected = el.value.slice(start, end);

    if (kind === 'bold') wrapSelection(el, '**', '**');
    else if (kind === 'italic') wrapSelection(el, '*', '*');
    else if (kind === 'code') wrapSelection(el, '`', '`');
    else if (kind === 'quote') prefixLines(el, '> ');
    else if (kind === 'list') prefixLines(el, '- ');
    else if (kind === 'olist') prefixLines(el, '1. ');
    else if (kind === 'codeblock') {
      // 代码块独立成段：前后补空行，光标落在语言标记后
      var before = el.value.slice(0, start);
      var lead = before && !/\n$/.test(before) ? '\n' : '';
      var body = selected || '';
      var block = lead + '```\n' + body + (body ? '\n' : '') + '```\n';
      el.value = before + block + el.value.slice(end);
      var caret = start + lead.length + 3 + (body ? body.length + 1 : 0);
      el.selectionStart = caret;
      el.selectionEnd = caret;
      el.dispatchEvent(new Event('input'));
      el.focus();
    } else if (kind === 'table') {
      // 2×2 空表格：前后补空行，光标落在第一行第一格
      var pre = el.value.slice(0, start);
      var lead = pre && !/\n$/.test(pre) ? '\n' : '';
      var skeleton = lead + '| 列 1 | 列 2 |\n| --- | --- |\n|  |  |\n';
      el.value = pre + skeleton + el.value.slice(end);
      var cellCaret = start + lead.length + 2; // 跳过 "| "
      el.selectionStart = cellCaret;
      el.selectionEnd = cellCaret;
      el.dispatchEvent(new Event('input'));
      el.focus();
    } else if (kind === 'link') {
      var url = window.prompt(btn.getAttribute('data-link-prompt') || 'https://');
      if (!url) return;
      var text = selected || window.prompt(btn.getAttribute('data-text-prompt') || '') || url;
      // 只接受 http(s) 与站内路径，与渲染器的白名单保持一致
      if (!/^(https?:\/\/|\/)/i.test(url)) {
        toast(btn.getAttribute('data-link-invalid') || 'Only http(s) links', 'error');
        return;
      }
      var md = '[' + text + '](' + url + ')';
      el.value = el.value.slice(0, start) + md + el.value.slice(end);
      var pos = start + md.length;
      el.selectionStart = pos;
      el.selectionEnd = pos;
      el.dispatchEvent(new Event('input'));
      el.focus();
    }
  });

  /* ---------------------------------------------------------------- image upload */

  // 服务端上限见 IMGBED_MAX_MB，这里只做提前提示
  var IMG_MAX_MB = 5;

  function composerTarget(node) {
    var form = node.closest('form');
    return form ? form.querySelector('textarea') : document.getElementById('content');
  }

  function insertText(el, text) {
    if (el.maxLength > 0 && el.value.length + text.length + 2 > el.maxLength) {
      toast('内容超出长度上限 / Content too long', 'error');
      return false;
    }
    var start = el.selectionStart == null ? el.value.length : el.selectionStart;
    var end = el.selectionEnd == null ? el.value.length : el.selectionEnd;
    var head = el.value.slice(0, start);
    var tail = el.value.slice(end);
    var lead = head && !/\n$/.test(head) ? '\n' : '';
    var block = lead + text + '\n';
    el.value = head + block + tail;
    var pos = (head + block).length;
    el.selectionStart = el.selectionEnd = pos;
    el.dispatchEvent(new Event('input'));
    el.focus();
    return true;
  }

  function uploadErrorText(data) {
    var map = {
      unauthorized: '请先登录 / Please sign in',
      not_configured: '图床未配置 / Image host not configured',
      no_file: '没有选择文件 / No file selected',
      too_large: '图片超过 ' + (data.maxMb || IMG_MAX_MB) + 'MB / Image too large',
      bad_type: '仅支持 JPG / PNG / WebP / GIF / JPG, PNG, WebP or GIF only',
      quota_exceeded: '今天的上传额度已用完 / Daily upload quota reached',
      storage_error: '存储写入失败，请重试 / Storage write failed',
      auth: '图床认证失败，请检查认证码 / Image host auth failed',
      timeout: '上传超时，请重试 / Upload timed out',
      rate_limited: '上传太频繁，请稍后再试 / Too many uploads',
      upstream: '图床返回异常 / Image host error',
    };
    return map[data.error] || '上传失败 / Upload failed';
  }

  // 单帖图片上限，与服务端 MAX_IMAGES_PER_POST 保持一致
  var MAX_IMAGES_PER_POST = 10;

  function countImages(el) {
    return (el.value.match(/!\[[^\]]*\]\([^)\s]+\)/g) || []).length;
  }

  function uploadOne(file, el) {
    if (!/^image\//.test(file.type || '')) {
      toast('仅支持图片 / Images only', 'error');
      return Promise.resolve();
    }
    if (countImages(el) >= MAX_IMAGES_PER_POST) {
      toast('一篇内容最多 ' + MAX_IMAGES_PER_POST + ' 张图片 / At most ' + MAX_IMAGES_PER_POST + ' images per post', 'error');
      return Promise.resolve();
    }
    if (file.size > IMG_MAX_MB * 1024 * 1024) {
      toast('图片超过 ' + IMG_MAX_MB + 'MB / Image too large', 'error');
      return Promise.resolve();
    }
    var fd = new FormData();
    fd.append('file', file);
    return fetch('/api/upload', {
      method: 'POST',
      body: fd,
      credentials: 'same-origin',
      headers: { accept: 'application/json', 'x-csrf-token': csrf() },
    })
      .then(function (r) {
        return r
          .json()
          .catch(function () {
            return { ok: false, error: 'upstream' };
          });
      })
      .then(function (data) {
        if (!data.ok) {
          toast(uploadErrorText(data), 'error');
          return;
        }
        if (insertText(el, data.markdown || '![](' + data.url + ')')) {
          toast('已插入图片 / Image inserted');
        }
      })
      .catch(function () {
        toast('上传失败，请检查网络 / Upload failed', 'error');
      });
  }

  function uploadImages(files, el, btn) {
    var list = [];
    for (var i = 0; i < files.length; i++) {
      if (files[i] && /^image\//.test(files[i].type || '')) list.push(files[i]);
    }
    if (!list.length) {
      toast('仅支持图片 / Images only', 'error');
      return;
    }
    if (btn) btn.disabled = true;
    toast(list.length > 1 ? '正在上传 ' + list.length + ' 张… / Uploading' : '正在上传… / Uploading');
    // 串行上传，保证 markdown 顺序与选择顺序一致
    var chain = Promise.resolve();
    list.forEach(function (file) {
      chain = chain.then(function () {
        return uploadOne(file, el);
      });
    });
    chain.then(function () {
      if (btn) btn.disabled = false;
    });
  }

  function pickImages(el, btn) {
    var input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.style.display = 'none';
    document.body.appendChild(input);
    input.addEventListener('change', function () {
      var files = input.files || [];
      uploadImages(files, el, btn);
      input.remove();
    });
    input.click();
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-image-upload]');
    if (!btn) return;
    e.preventDefault();
    var el = composerTarget(btn);
    if (el) pickImages(el, btn);
  });

  // 粘贴 / 拖拽：只在带上传入口的编辑框上启用
  document.querySelectorAll('form textarea').forEach(function (el) {
    var form = el.closest('form');
    var btn = form ? form.querySelector('[data-image-upload]') : null;
    if (!btn) return;

    el.addEventListener('paste', function (ev) {
      var data = ev.clipboardData;
      if (!data) return;
      var files = [];
      for (var i = 0; i < data.items.length; i++) {
        var item = data.items[i];
        if (item.kind === 'file') {
          var f = item.getAsFile();
          if (f && /^image\//.test(f.type || '')) files.push(f);
        }
      }
      if (!files.length) return;
      ev.preventDefault();
      uploadImages(files, el, null);
    });

    el.addEventListener('dragover', function (ev) {
      if (!ev.dataTransfer) return;
      ev.preventDefault();
      el.classList.add('is-drop');
    });
    el.addEventListener('dragleave', function () {
      el.classList.remove('is-drop');
    });
    el.addEventListener('drop', function (ev) {
      if (!ev.dataTransfer) return;
      el.classList.remove('is-drop');
      var files = ev.dataTransfer.files;
      if (!files || !files.length) return;
      ev.preventDefault();
      uploadImages(files, el, null);
    });
  });

  // 实时预览（/new 用 #content，编辑页用 textarea[data-preview-area]）
  var previewBtn = document.querySelector('[data-preview-toggle]');
  if (previewBtn) {
    previewBtn.addEventListener('click', function () {
      var area = document.querySelector('form textarea[data-preview-area]') || document.getElementById('content');
      var box = area && area.form ? area.form.querySelector('.preview-box') : document.getElementById('previewBox');
      if (!area || !box) return;
      if (!box.hasAttribute('hidden')) {
        box.setAttribute('hidden', '');
        area.removeAttribute('hidden');
        return;
      }
      var fd = new FormData();
      fd.append('content', area.value);
      fd.append('_csrf', csrf());
      fetch('/api/preview', { method: 'POST', body: fd, headers: { accept: 'application/json' } })
        .then(function (r) {
          return r.json();
        })
        .then(function (data) {
          if (!data.ok) return;
          box.innerHTML = data.html || '<p class="muted">—</p>';
          if (typeof scheduleCharts === 'function') scheduleCharts();
          box.removeAttribute('hidden');
          // 预览框从 hidden 变可见后才有真实宽度，表格的滚动状态要重新算一次
          if (typeof scheduleTables === 'function') scheduleTables();
          area.setAttribute('hidden', '');
        })
        .catch(function () {});
    });
  }

  /* ---------------------------------------------------------------- 草稿自动保存 */

  // 规则：/new 页的标题+正文、主题回复框、私信输入框，按路径维度存 localStorage
  var draftTargets = [];
  var newContent = document.getElementById('content');
  var newTitle = document.getElementById('title');
  if (newContent && newTitle) {
    draftTargets.push([newTitle, 'cfbbs-draft:new:title']);
    draftTargets.push([newContent, 'cfbbs-draft:new:content']);
  }
  var replyBox = document.getElementById('replyContent');
  var topicMatch = location.pathname.match(/^\/t\/(\d+)/);
  if (replyBox && topicMatch) draftTargets.push([replyBox, 'cfbbs-draft:reply:' + topicMatch[1]]);
  // 编辑页：按帖子 id 存草稿，避免误关页面丢掉改动
  var editContent = document.getElementById('editContent');
  var editMatch = location.pathname.match(/^\/post\/(\d+)\/edit/);
  if (editContent && editMatch) {
    draftTargets.push([editContent, 'cfbbs-draft:edit:' + editMatch[1]]);
    var editTitle = document.getElementById('editTitle');
    if (editTitle) draftTargets.push([editTitle, 'cfbbs-draft:edit-title:' + editMatch[1]]);
  }
  document.querySelectorAll('.dm-compose textarea[name="body"]').forEach(function (el) {
    draftTargets.push([el, 'cfbbs-draft:dm:' + location.pathname]);
  });

  // 草稿保存到两种地方：
  //   1. localStorage —— 永远可用，无账号 / 未登录时就是它
  //   2. 账号草稿（/api/draft）—— 登录后额外同步一份，换设备也能接着写
  // 服务端失败不影响本地保存，只是不会跨设备。
  var draftSignedIn = document.body.getAttribute('data-auth') === '1';

  // 服务端同步需要的槽位信息（kind + 关联的主题 / 楼层）
  function draftSlot() {
    var newForm = document.getElementById('composeForm');
    if (newForm) return { kind: 'new', topicId: null, postId: null };
    var editArea = document.getElementById('editContent');
    if (editArea && editMatch) return { kind: 'edit', topicId: null, postId: Number(editMatch[1]) };
    if (replyBox && topicMatch) return { kind: 'reply', topicId: Number(topicMatch[1]), postId: null };
    return null;
  }

  function syncDraftToServer(slot, titleEl, contentEl, tagsEl) {
    if (!draftSignedIn || !window.fetch) return;
    var fd = new FormData();
    fd.append('_csrf', csrf());
    fd.append('kind', slot.kind);
    if (slot.topicId) fd.append('topic_id', String(slot.topicId));
    if (slot.postId) fd.append('post_id', String(slot.postId));
    if (titleEl) fd.append('title', titleEl.value);
    fd.append('content', contentEl.value);
    if (tagsEl) fd.append('tags', tagsEl.value);
    fetch('/api/draft', {
      method: 'POST',
      body: fd,
      credentials: 'same-origin',
      headers: { accept: 'application/json', 'x-csrf-token': csrf() },
    }).catch(function () {});
  }

  draftTargets.forEach(function (pair) {
    var el = pair[0];
    var key = pair[1];
    var timer = null;

    try {
      var saved = localStorage.getItem(key);
      // 新建/回复框默认是空的；编辑页预填了原文，只有草稿与原文不同时才覆盖
      if (saved && saved !== el.value) {
        el.value = saved;
        el.dispatchEvent(new Event('input', { bubbles: false }));
      }
    } catch (e) {}

    el.addEventListener('input', function () {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        try {
          if (el.value.trim()) localStorage.setItem(key, el.value);
          else localStorage.removeItem(key);
        } catch (e) {}
        // 同一表单里的标题 / 标签也一起带上，草稿列表才能显示有意义的名字
        var form = el.form;
        var slot = draftSlot();
        if (form && slot) {
          syncDraftToServer(
            slot,
            form.querySelector('input[name="title"]'),
            form.querySelector('textarea[name="content"]'),
            form.querySelector('input[name="tags"]'),
          );
        }
      }, 700);
    });

    // 提交成功即清除（跟随表单提交；失败时刷新会恢复）
    if (el.form) {
      el.form.addEventListener('submit', function () {
        try {
          localStorage.removeItem(key);
        } catch (e) {}
        // 服务端那份也删掉，否则草稿列表会留着已经发布过的内容
        var slot = draftSlot();
        if (slot && draftSignedIn && window.fetch) {
          var fd = new FormData();
          fd.append('_csrf', csrf());
          fd.append('kind', slot.kind);
          if (slot.topicId) fd.append('topic_id', String(slot.topicId));
          if (slot.postId) fd.append('post_id', String(slot.postId));
          fd.append('content', '');
          fetch('/api/draft', {
            method: 'POST',
            body: fd,
            credentials: 'same-origin',
            keepalive: true,
            headers: { accept: 'application/json', 'x-csrf-token': csrf() },
          }).catch(function () {});
        }
      });
    }
  });

  /* ---------------------------------------------------------------- auto-grow */

  document.querySelectorAll('textarea.auto-grow').forEach(function (el) {
    var resize = function () {
      el.style.height = 'auto';
      el.style.height = Math.min(el.scrollHeight, 420) + 'px';
    };
    el.addEventListener('input', resize);
    resize();
  });

  /* ---------------------------------------------------------------- 图片放大 */

  // 帖子正文里的图片（截图、示意图）点击后全屏查看。
  // 原生 <dialog> 提供焦点陷阱与 Esc 关闭，不依赖任何库。
  var lightbox = null;

  function buildLightbox() {
    var dlg = document.createElement('dialog');
    // 标签由服务端提供，英文界面不再混中文
    var host = document.getElementById('lbLabels');
    var closeLabel = (host && host.getAttribute('data-close')) || 'Close';
    var titleLabel = (host && host.getAttribute('data-title')) || 'Image preview';
    dlg.className = 'lightbox';
    dlg.setAttribute('aria-label', titleLabel);
    dlg.innerHTML =
      '<button class="lightbox-close" type="button" aria-label="' + closeLabel + '">&times;</button>' +
      '<img class="lightbox-img" alt="" />';
    document.body.appendChild(dlg);

    // 点击遮罩（图片以外的区域）关闭
    dlg.addEventListener('click', function (e) {
      if (e.target === dlg) dlg.close();
    });
    dlg.querySelector('.lightbox-close').addEventListener('click', function () {
      dlg.close();
    });
    // 打开时锁住背景滚动；关闭后解锁并把焦点还给来源图片
    dlg.addEventListener('close', function () {
      document.documentElement.classList.remove('lightbox-open');
      var back = dlg.getAttribute('data-from');
      dlg.removeAttribute('open');
      if (back) {
        var el = document.getElementById(back);
        if (el) el.focus();
      }
    });
    return dlg;
  }

  document.addEventListener('click', function (e) {
    var img = e.target.closest('.md img, .preview-box img');
    if (!img) return;
    // 需要一个稳定的 id 才能在关闭后把焦点还回来
    if (!img.id) {
      img.id = 'lbimg' + Math.random().toString(36).slice(2, 9);
      img.setAttribute('tabindex', '-1');
    }
    if (!lightbox) lightbox = buildLightbox();
    var big = lightbox.querySelector('.lightbox-img');
    big.src = img.getAttribute('src') || '';
    big.alt = img.getAttribute('alt') || '';
    lightbox.setAttribute('data-from', img.id);
    document.documentElement.classList.add('lightbox-open');
    if (typeof lightbox.showModal === 'function') lightbox.showModal();
    else lightbox.setAttribute('open', '');
  });

  /* ---------------------------------------------------------------- markdown charts */

  // 服务端渲染 .md-chart 占位（data-chart 是 JSON），这里用原生 SVG 画出来。
  // 颜色全部用 var(--chart-N) / var(--text-3) 等主题变量，深浅色切换无需重绘。

  var CHART_SERIES = 8;

  function chartColor(i) {
    return 'var(--chart-' + ((i % CHART_SERIES) + 1) + ')';
  }

  function chartNum(v) {
    var abs = Math.abs(v);
    if (abs >= 1e9) return (v / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
    if (abs >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
    if (abs >= 1e3) return (v / 1e3).toFixed(abs >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k';
    if (abs >= 1) return String(Math.round(v * 10) / 10);
    return String(Math.round(v * 100) / 100);
  }

  /** 取整到 1/2/5×10^n 的刻度，避免 60500 这种轴标签 */
  function chartScale(min, max, count) {
    if (min > max) {
      var t = min;
      min = max;
      max = t;
    }
    if (min === max) max = min + (min === 0 ? 1 : Math.abs(min) * 0.1);
    var raw = (max - min) / Math.max(1, count);
    var mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var norm = raw / mag;
    var step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
    var lo = Math.floor(min / step) * step;
    var hi = Math.ceil(max / step) * step;
    var ticks = [];
    for (var v = lo; v <= hi + step / 2; v += step) ticks.push(Math.abs(v) < step / 1e6 ? 0 : v);
    return { min: lo, max: hi, ticks: ticks };
  }

  function chartSvgEl(name, attrs) {
    var el = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (var k in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, k)) el.setAttribute(k, attrs[k]);
    }
    return el;
  }

  function chartText(content, x, y, attrs) {
    var el = chartSvgEl('text', x == null ? {} : { x: x, y: y });
    el.style.fill = 'var(--text-3)';
    el.style.fontSize = '11px';
    for (var k in attrs || {}) {
      if (Object.prototype.hasOwnProperty.call(attrs, k)) el.setAttribute(k, attrs[k]);
    }
    el.textContent = content;
    return el;
  }

  function renderChart(figure) {
    var canvas = figure.querySelector('.md-chart-canvas');
    if (!canvas) return;
    var spec;
    try {
      spec = JSON.parse(figure.getAttribute('data-chart') || '');
    } catch (e) {
      return;
    }
    if (!spec || !spec.x || !spec.series || !spec.series.length) return;

    var width = Math.max(260, Math.floor(canvas.clientWidth || 0));
    var height = width < 460 ? 220 : 260;
    var hasRight = spec.series.some(function (s) {
      return s.axis === 'right';
    });
    var padL = 52;
    var padR = hasRight ? 52 : 16;
    var padT = 14;
    var padB = 34;
    var plotW = Math.max(60, width - padL - padR);
    var plotH = Math.max(60, height - padT - padB);
    var n = spec.x.length;

    var leftVals = [];
    var rightVals = [];
    spec.series.forEach(function (s) {
      (s.data || []).forEach(function (v) {
        if (typeof v !== 'number') return;
        (s.axis === 'right' ? rightVals : leftVals).push(v);
      });
    });

    canvas.textContent = '';
    var svg = chartSvgEl('svg', {
      viewBox: '0 0 ' + width + ' ' + height,
      width: width,
      height: height,
      'aria-hidden': 'true',
      focusable: 'false',
    });

    var empty = !leftVals.length && !rightVals.length;
    figure.classList.toggle('is-empty', empty);
    canvas.setAttribute('data-empty', empty ? '暂无可绘制的数据 / No data' : '');
    if (empty) {
      // 标记已处理，避免 MutationObserver 反复触发重绘
      figure.setAttribute('data-chart-ready', '1');
      return;
    }

    function axisScale(vals) {
      var lo = Math.min.apply(null, vals);
      var hi = Math.max.apply(null, vals);
      if (lo > 0) lo = 0;
      if (hi < 0) hi = 0;
      return chartScale(lo, hi, 5);
    }
    var leftScale = axisScale(leftVals.length ? leftVals : [0, 1]);
    var rightScale = hasRight ? axisScale(rightVals.length ? rightVals : [0, 1]) : null;

    function yPos(scale, v) {
      return padT + plotH * (1 - (v - scale.min) / (scale.max - scale.min || 1));
    }

    // 横向网格 + 左轴刻度
    leftScale.ticks.forEach(function (t) {
      var y = yPos(leftScale, t);
      var line = chartSvgEl('line', { x1: padL, y1: y, x2: padL + plotW, y2: y });
      line.style.stroke = 'var(--border)';
      line.style.strokeWidth = '1';
      if (t !== 0) line.style.strokeDasharray = '3 4';
      svg.appendChild(line);
      svg.appendChild(chartText(chartNum(t), padL - 8, y + 4, { 'text-anchor': 'end' }));
    });
    if (rightScale) {
      rightScale.ticks.forEach(function (t) {
        svg.appendChild(chartText(chartNum(t), padL + plotW + 8, yPos(rightScale, t) + 4, { 'text-anchor': 'start' }));
      });
    }

    var xPos;
    var bandW = plotW / Math.max(1, n);
    if (spec.type === 'bar') {
      xPos = function (i) {
        return padL + bandW * (i + 0.5);
      };
    } else {
      xPos = function (i) {
        return padL + (n === 1 ? plotW / 2 : (plotW * i) / (n - 1));
      };
    }

    // x 轴标签抽稀：每个标签至少 64px，否则隔几个画一个
    var stride = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 64))));
    for (var i = 0; i < n; i++) {
      if (i % stride !== 0) continue;
      svg.appendChild(chartText(String(spec.x[i]), xPos(i), padT + plotH + 20, { 'text-anchor': 'middle' }));
    }
    var base = chartSvgEl('line', { x1: padL, y1: padT + plotH, x2: padL + plotW, y2: padT + plotH });
    base.style.stroke = 'var(--border-strong)';
    svg.appendChild(base);

    if (spec.type === 'bar') {
      var groups = spec.series.length;
      var barW = Math.max(2, (bandW * 0.72) / groups);
      spec.series.forEach(function (s, si) {
        var scale = s.axis === 'right' && rightScale ? rightScale : leftScale;
        (s.data || []).forEach(function (v, idx) {
          if (typeof v !== 'number') return;
          var zero = yPos(scale, 0);
          var y = yPos(scale, v);
          var x = xPos(idx) - (bandW * 0.72) / 2 + barW * si;
          var rect = chartSvgEl('rect', {
            x: x,
            y: Math.min(y, zero),
            width: barW,
            height: Math.max(1, Math.abs(zero - y)),
            rx: Math.min(2, barW / 2),
          });
          rect.style.fill = chartColor(si);
          var title = chartSvgEl('title');
          title.textContent = spec.x[idx] + ' · ' + (s.name || 'series') + ': ' + v.toLocaleString();
          rect.appendChild(title);
          svg.appendChild(rect);
        });
      });
    } else {
      spec.series.forEach(function (s, si) {
        var scale = s.axis === 'right' && rightScale ? rightScale : leftScale;
        var d = '';
        var pen = false;
        (s.data || []).forEach(function (v, idx) {
          if (typeof v !== 'number') {
            pen = false;
            return;
          }
          d += (pen ? 'L' : 'M') + xPos(idx).toFixed(2) + ' ' + yPos(scale, v).toFixed(2) + ' ';
          pen = true;
        });
        if (d) {
          var path = chartSvgEl('path', { d: d.trim(), fill: 'none' });
          path.style.stroke = chartColor(si);
          path.style.strokeWidth = '2';
          path.style.strokeLinejoin = 'round';
          path.style.strokeLinecap = 'round';
          svg.appendChild(path);
        }
        (s.data || []).forEach(function (v, idx) {
          if (typeof v !== 'number') return;
          var dot = chartSvgEl('circle', { cx: xPos(idx), cy: yPos(scale, v), r: n > 40 ? 2 : 3 });
          dot.style.fill = chartColor(si);
          var title = chartSvgEl('title');
          title.textContent = spec.x[idx] + ' · ' + (s.name || 'series') + ': ' + v.toLocaleString();
          dot.appendChild(title);
          svg.appendChild(dot);
        });
      });
    }

    canvas.appendChild(svg);

    // 图例（HTML，便于换行和主题色块）
    var oldLegend = figure.querySelector('.md-chart-legend');
    if (oldLegend) oldLegend.remove();
    var legend = document.createElement('div');
    legend.className = 'md-chart-legend';
    spec.series.forEach(function (s, si) {
      var item = document.createElement('span');
      item.className = 'md-chart-legend-item';
      var sw = document.createElement('span');
      sw.className = 'md-chart-swatch';
      sw.style.background = chartColor(si);
      var label = document.createElement('span');
      label.textContent = s.name || 'series ' + (si + 1);
      item.appendChild(sw);
      item.appendChild(label);
      if (s.axis === 'right') {
        var note = document.createElement('span');
        note.className = 'md-chart-legend-note';
        note.textContent = '(右轴)';
        item.appendChild(note);
      }
      legend.appendChild(item);
    });
    canvas.parentNode.insertBefore(legend, canvas);

    figure.setAttribute('data-chart-ready', '1');
  }

  function renderCharts() {
    document.querySelectorAll('.md-chart').forEach(function (figure) {
      // 宽度变了要重绘；首次因宽高未知，等一帧拿到真实宽度
      var canvas = figure.querySelector('.md-chart-canvas');
      if (!canvas) return;
      var w = Math.floor(canvas.clientWidth || 0);
      if (figure.getAttribute('data-chart-width') === String(w) && figure.hasAttribute('data-chart-ready')) return;
      figure.setAttribute('data-chart-width', String(w));
      try {
        renderChart(figure);
      } catch (e) {
        // 坏数据不应该影响正文其余部分
      }
      // 审计修复：JS 绘图成功后隐藏服务端的数据表格（爬虫 / 无 JS 用户仍可见真实数值）
      var dataEl = figure.querySelector('.md-chart-data');
      if (dataEl && figure.querySelector('.md-chart-canvas svg')) dataEl.setAttribute('hidden', '');
    });
  }

  var chartTimer = 0;
  function scheduleCharts() {
    if (chartTimer) return;
    chartTimer = window.setTimeout(function () {
      chartTimer = 0;
      renderCharts();
    }, 80);
  }

  renderCharts();
  window.addEventListener('resize', scheduleCharts);
  if (typeof ResizeObserver === 'function') {
    var chartRO = new ResizeObserver(scheduleCharts);
    document.querySelectorAll('.md-chart-canvas').forEach(function (el) {
      chartRO.observe(el);
    });
  }
  // 实时预览会把 .preview-box 的 innerHTML 整体替换，只盯这几个容器补画，
  // 不给整个 body 挂监听（那会让 toast / 弹窗等无关变动都触发一轮扫描）
  if (typeof MutationObserver === 'function') {
    var previewMO = new MutationObserver(scheduleCharts);
    document.querySelectorAll('.preview-box').forEach(function (box) {
      previewMO.observe(box, { childList: true });
    });
  }

  /* ---------------------------------------------------------------- 表格横向滚动提示 */

  // 表格比容器宽时，只在「还有内容的那一侧」显示渐隐（样式在 app.css 的 .table-wrap.is-scrollable）
  // is-scrollable: 溢出可滑；at-start / at-end: 已经滑到两端，对应那一侧不再压暗
  function syncTables() {
    document.querySelectorAll('.md .table-wrap').forEach(function (wrap) {
      var max = wrap.scrollWidth - wrap.clientWidth;
      var scrollable = max > 1;
      wrap.classList.toggle('is-scrollable', scrollable);
      if (!scrollable) {
        wrap.classList.remove('at-start', 'at-end');
        return;
      }
      wrap.classList.toggle('at-start', wrap.scrollLeft <= 1);
      wrap.classList.toggle('at-end', wrap.scrollLeft >= max - 1);
    });
  }

  var tableTimer = 0;
  function scheduleTables() {
    if (tableTimer) return;
    tableTimer = window.setTimeout(function () {
      tableTimer = 0;
      syncTables();
    }, 80);
  }

  syncTables();
  window.addEventListener('resize', scheduleTables);
  // scroll 事件不冒泡，用捕获阶段统一收；滑表格本身只需要改两个类，开销极小
  document.addEventListener(
    'scroll',
    function (e) {
      var t = e.target;
      if (t && t.classList && t.classList.contains('table-wrap')) syncTables();
    },
    { capture: true, passive: true }
  );
  if (typeof ResizeObserver === 'function') {
    var tableRO = new ResizeObserver(scheduleTables);
    document.querySelectorAll('.md .table-wrap').forEach(function (el) {
      tableRO.observe(el);
    });
  }
  // 实时预览会把 .preview-box 的 innerHTML 整体替换，里面的表格要重新登记
  if (typeof MutationObserver === 'function') {
    var tableMO = new MutationObserver(function () {
      if (typeof tableRO !== 'undefined') {
        document.querySelectorAll('.md .table-wrap').forEach(function (el) {
          tableRO.observe(el);
        });
      }
      scheduleTables();
    });
    document.querySelectorAll('.preview-box').forEach(function (box) {
      tableMO.observe(box, { childList: true });
    });
  }
})();
