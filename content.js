/**
 * Content Script
 * 职责：
 * 1. 扫描页面文本节点
 * 2. 批量发送翻译请求
 * 3. 在原文下方注入翻译结果
 * 4. 管理翻译开关状态
 */

(() => {
  'use strict';

  // ============================================================
  // 配置
  // ============================================================

  const CONFIG = {
    // 批量大小：每次 API 调用翻译的段落数
    BATCH_SIZE: 5,
    // 最小文本长度（太短的不翻译）
    MIN_TEXT_LENGTH: 4,
    // 需要翻译的块级元素选择器
    TEXT_SELECTORS: 'p, h1, h2, h3, h4, h5, h6, li, td, th, blockquote, figcaption, dt, dd',
    // 导航/菜单等区域内的行内元素（单独扫描这些区域）
    NAV_SELECTORS: 'nav a, header a, aside a, [role="navigation"] a, [role="menu"] a, .dropdown a, .menu a',
    // 跳过这些区域内的元素
    SKIP_SELECTORS: 'script, style, noscript, svg, .ai-translate-result',
    // 翻译结果的 CSS 类名
    TRANSLATE_CLASS: 'ai-translate-result',
    // 标记已处理的属性
    PROCESSED_ATTR: 'data-ai-translated'
  };

  // ============================================================
  // 状态
  // ============================================================

  let isTranslating = false;
  let isEnabled = false;

  // ============================================================
  // DOM 扫描
  // ============================================================

  /**
   * 判断文本是否为中文（主要是中文则跳过）
   */
  function isMainlyChinese(text) {
    const chineseChars = text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g);
    if (!chineseChars) return false;
    const totalAlphaNum = text.replace(/[\s\d\p{P}]/gu, '').length;
    return totalAlphaNum > 0 && (chineseChars.length / totalAlphaNum) > 0.5;
  }

  /**
   * 判断元素是否在 SKIP_SELECTORS 范围内
   */
  function shouldSkip(el) {
    return el.closest(CONFIG.SKIP_SELECTORS) !== null;
  }

  /**
   * 判断元素是否对用户可见
   * 隐藏元素不翻译，等它显示时再由 MutationObserver 触发
   */
  function isElementVisible(el) {
    // 快速路径：无尺寸的元素一定不可见
    if (el.offsetWidth === 0 && el.offsetHeight === 0) return false;

    // 检查自身及所有祖先的 computed style
    let node = el;
    while (node && node !== document.body) {
      const style = getComputedStyle(node);
      if (style.display === 'none') return false;
      if (style.visibility === 'hidden') return false;
      if (style.opacity === '0') return false;
      if (style.clipPath === 'inset(100%)') return false;
      node = node.parentElement;
    }

    // 最终检查：用 getBoundingClientRect 确认元素在视口附近
    // 处理 position:absolute + left:-9999px 等屏幕外隐藏方式
    const rect = el.getBoundingClientRect();
    // 允许一定的超出范围（页面可能有横向滚动）
    if (rect.right < -500 || rect.left > window.innerWidth + 500) return false;
    if (rect.bottom < -500 || rect.top > window.innerHeight + 5000) return false;

    return true;
  }

  /**
   * 获取元素的纯文本内容（去除子翻译结果）
   */
  function getOriginalText(el) {
    const clone = el.cloneNode(true);
    clone.querySelectorAll('.' + CONFIG.TRANSLATE_CLASS).forEach(t => t.remove());
    return clone.textContent.trim();
  }

  /**
   * 收集需要翻译的元素（只收集可见元素）
   */
  function collectTranslatableElements() {
    const result = [];
    const seen = new Set();

    // 扫描主体块级元素
    const blockElements = document.querySelectorAll(CONFIG.TEXT_SELECTORS);
    for (const el of blockElements) {
      if (el.hasAttribute(CONFIG.PROCESSED_ATTR)) continue;
      if (shouldSkip(el)) continue;
      if (!isElementVisible(el)) continue;
      const text = getOriginalText(el);
      if (text.length < CONFIG.MIN_TEXT_LENGTH) continue;
      if (isMainlyChinese(text)) continue;
      result.push({ element: el, text });
      seen.add(el);
    }

    // 扫描导航/菜单区域的链接（这些不在块级选择器中）
    const navElements = document.querySelectorAll(CONFIG.NAV_SELECTORS);
    for (const el of navElements) {
      if (seen.has(el)) continue;
      if (el.hasAttribute(CONFIG.PROCESSED_ATTR)) continue;
      if (shouldSkip(el)) continue;
      if (!isElementVisible(el)) continue;
      // 跳过父级已经被翻译的
      if (el.closest('[' + CONFIG.PROCESSED_ATTR + ']')) continue;
      const text = getOriginalText(el);
      if (text.length < CONFIG.MIN_TEXT_LENGTH) continue;
      if (isMainlyChinese(text)) continue;
      result.push({ element: el, text });
    }

    return result;
  }

  // ============================================================
  // 翻译注入
  // ============================================================

  /**
   * 在元素下方注入翻译结果
   */
  function injectTranslation(el, translatedText) {
    // 标记已处理（即使不注入也标记，避免重复尝试）
    el.setAttribute(CONFIG.PROCESSED_ATTR, 'true');

    // 如果翻译结果跟原文基本一样（品牌名、URL 等），不注入
    const originalText = getOriginalText(el);
    const normalize = s => s.replace(/[\s\p{P}]/gu, '').toLowerCase();
    if (normalize(translatedText) === normalize(originalText)) return;

    const isInline = el.tagName === 'A' || el.tagName === 'SPAN';

    if (isInline) {
      // 行内元素（如导航链接）：在元素内部追加翻译，用括号包裹
      const translated = document.createElement('span');
      translated.className = CONFIG.TRANSLATE_CLASS;
      translated.textContent = ' (' + translatedText + ')';
      translated.style.display = 'inline';
      el.appendChild(translated);
    } else if (el.tagName === 'LI') {
      // li：注入到 li 内部末尾
      const wrapper = document.createElement('div');
      wrapper.className = CONFIG.TRANSLATE_CLASS;
      wrapper.textContent = translatedText;
      el.appendChild(wrapper);
    } else {
      // 块级元素：插入到元素后面
      const wrapper = document.createElement('div');
      wrapper.className = CONFIG.TRANSLATE_CLASS;
      wrapper.textContent = translatedText;
      el.insertAdjacentElement('afterend', wrapper);
    }
  }

  /**
   * 移除所有翻译结果
   */
  function removeAllTranslations() {
    document.querySelectorAll('.' + CONFIG.TRANSLATE_CLASS).forEach(el => el.remove());
    document.querySelectorAll(`[${CONFIG.PROCESSED_ATTR}]`).forEach(el => {
      el.removeAttribute(CONFIG.PROCESSED_ATTR);
    });
  }

  // ============================================================
  // 翻译流程
  // ============================================================

  /**
   * 显示翻译进度
   */
  function showProgress(current, total) {
    let bar = document.getElementById('ai-translate-progress');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'ai-translate-progress';
      document.body.appendChild(bar);
    }
    if (current >= total) {
      bar.remove();
      return;
    }
    const pct = Math.round((current / total) * 100);
    bar.textContent = `翻译中... ${current}/${total} (${pct}%)`;
    bar.style.cssText = `
      position: fixed; top: 10px; right: 10px; z-index: 2147483647;
      background: #1a73e8; color: white; padding: 8px 16px;
      border-radius: 20px; font-size: 13px; font-family: system-ui, sans-serif;
      box-shadow: 0 2px 8px rgba(0,0,0,0.2); transition: opacity 0.3s;
    `;
  }

  function showError(msg) {
    let toast = document.getElementById('ai-translate-error');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'ai-translate-error';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.style.cssText = `
      position: fixed; top: 10px; right: 10px; z-index: 2147483647;
      background: #d93025; color: white; padding: 10px 18px;
      border-radius: 8px; font-size: 13px; font-family: system-ui, sans-serif;
      box-shadow: 0 2px 8px rgba(0,0,0,0.3); max-width: 400px;
    `;
    setTimeout(() => toast.remove(), 6000);
  }

  /**
   * 执行整页翻译
   */
  async function translatePage() {
    if (isTranslating) return;
    isTranslating = true;

    const items = collectTranslatableElements();
    if (items.length === 0) {
      isTranslating = false;
      return;
    }

    // 分批翻译
    const batches = [];
    for (let i = 0; i < items.length; i += CONFIG.BATCH_SIZE) {
      batches.push(items.slice(i, i + CONFIG.BATCH_SIZE));
    }

    let processed = 0;
    showProgress(0, items.length);

    for (const batch of batches) {
      if (!isEnabled) break; // 用户可能中途关闭

      const texts = batch.map(item => item.text);

      try {
        const response = await new Promise((resolve, reject) => {
          chrome.runtime.sendMessage(
            { type: 'TRANSLATE_BATCH', texts },
            (res) => {
              if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
              }
              if (!res.success) {
                reject(new Error(res.error));
                return;
              }
              resolve(res.translations);
            }
          );
        });

        // 注入翻译结果
        for (let i = 0; i < batch.length; i++) {
          if (response[i]) {
            injectTranslation(batch[i].element, response[i]);
          }
        }
      } catch (err) {
        showError(`翻译失败: ${err.message}`);
        break;
      }

      processed += batch.length;
      showProgress(processed, items.length);
    }

    showProgress(items.length, items.length); // 移除进度条
    isTranslating = false;

    // 翻译期间有新内容出现，立即处理
    if (pendingTranslate) {
      pendingTranslate = false;
      scheduleTranslate();
    }
  }

  // ============================================================
  // MutationObserver（处理动态加载内容 + 悬停弹出菜单）
  // ============================================================

  let observer = null;
  let debounceTimer = null;
  let pendingTranslate = false;

  function scheduleTranslate() {
    if (!isEnabled) return;

    // 如果正在翻译，标记待处理，当前翻译完成后会自动触发
    if (isTranslating) {
      pendingTranslate = true;
      return;
    }

    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      translatePage();
    }, 300);
  }

  function startObserver() {
    if (observer) return;

    observer = new MutationObserver((mutations) => {
      if (!isEnabled) return;

      let hasRelevantChange = false;
      for (const m of mutations) {
        // 忽略我们自己注入的翻译节点
        if (m.type === 'childList') {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1 && !node.classList?.contains(CONFIG.TRANSLATE_CLASS)) {
              hasRelevantChange = true;
              break;
            }
          }
          if (hasRelevantChange) break;
        }
        if (m.type === 'attributes') {
          // 忽略我们自己标记的属性变化
          if (m.target.classList?.contains(CONFIG.TRANSLATE_CLASS)) continue;
          hasRelevantChange = true;
          break;
        }
      }

      if (hasRelevantChange) {
        scheduleTranslate();
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'aria-hidden', 'aria-expanded', 'visibility', 'opacity']
    });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    clearTimeout(debounceTimer);
  }

  // ============================================================
  // 消息监听
  // ============================================================

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'STATE_CHANGED') {
      isEnabled = message.enabled;
      if (isEnabled) {
        translatePage();
        startObserver();
      } else {
        stopObserver();
        removeAllTranslations();
      }
    }
    if (message.type === 'PING') {
      sendResponse({ alive: true });
    }
  });

})();
