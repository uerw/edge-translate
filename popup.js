/**
 * Popup Script
 * 控制翻译开关、导航到设置页
 */

document.addEventListener('DOMContentLoaded', async () => {
  const toggleSwitch = document.getElementById('toggleSwitch');
  const translateBtn = document.getElementById('translateBtn');
  const settingsBtn = document.getElementById('settingsBtn');
  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');
  const noConfig = document.getElementById('noConfig');
  const goSettings = document.getElementById('goSettings');

  // 检查是否已配置 API（支持 OpenAI 和腾讯混元两种模式）
  const config = await chrome.storage.local.get([
    'apiMode', 'apiBaseUrl', 'apiKey', 'modelName',
    'tencentSecretId', 'tencentSecretKey'
  ]);
  const hasConfig = config.apiMode === 'tencent'
    ? (config.tencentSecretId && config.tencentSecretKey && config.modelName)
    : (config.apiBaseUrl && config.apiKey && config.modelName);

  if (!hasConfig) {
    noConfig.style.display = 'block';
    translateBtn.disabled = true;
    translateBtn.style.opacity = '0.5';
    translateBtn.style.cursor = 'not-allowed';
  }

  // 获取当前 tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  // 检查是否是浏览器内部页面（无法注入 content script）
  const tabUrl = tab?.url || '';
  const isRestrictedPage = /^(chrome|edge|about|devtools):/.test(tabUrl);
  if (isRestrictedPage) {
    noConfig.style.display = 'block';
    noConfig.textContent = '⚠️ 此页面不支持翻译（浏览器内部页面）';
    translateBtn.disabled = true;
    translateBtn.style.opacity = '0.5';
    translateBtn.style.cursor = 'not-allowed';
  }

  // 获取当前翻译状态
  chrome.runtime.sendMessage({ type: 'GET_STATE', tabId: tab.id }, (res) => {
    if (res?.enabled) {
      toggleSwitch.checked = true;
      statusDot.classList.add('active');
      statusText.textContent = '翻译中';
      translateBtn.textContent = '🔄 重新翻译';
    }
  });

  // 更新 UI 状态
  function updateUI(enabled) {
    toggleSwitch.checked = enabled;
    if (enabled) {
      statusDot.classList.add('active');
      statusText.textContent = '翻译中';
      translateBtn.textContent = '🔄 重新翻译';
    } else {
      statusDot.classList.remove('active');
      statusText.textContent = '已关闭';
      translateBtn.textContent = '🔄 翻译当前页面';
    }
  }

  // 开关切换
  toggleSwitch.addEventListener('change', () => {
    if (!hasConfig) {
      toggleSwitch.checked = false;
      noConfig.style.display = 'block';
      return;
    }
    chrome.runtime.sendMessage({ type: 'TOGGLE_TRANSLATE', tabId: tab.id }, (res) => {
      updateUI(res?.enabled);
    });
  });

  // 翻译按钮
  translateBtn.addEventListener('click', () => {
    if (!hasConfig) return;
    if (!toggleSwitch.checked) {
      chrome.runtime.sendMessage({ type: 'TOGGLE_TRANSLATE', tabId: tab.id }, (res) => {
        updateUI(res?.enabled);
      });
    } else {
      // 已经开启，重新翻译 = 先关再开
      chrome.runtime.sendMessage({ type: 'TOGGLE_TRANSLATE', tabId: tab.id }, () => {
        setTimeout(() => {
          chrome.runtime.sendMessage({ type: 'TOGGLE_TRANSLATE', tabId: tab.id }, (res) => {
            updateUI(res?.enabled);
          });
        }, 300);
      });
    }
  });

  // 设置按钮
  settingsBtn.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  // goSettings 链接
  if (goSettings) {
    goSettings.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.runtime.openOptionsPage();
    });
  }
});
