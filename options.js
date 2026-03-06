/**
 * Options Page Script
 * 职责：
 * 1. 加载/保存 API 配置到 chrome.storage.local
 * 2. 预设按钮自动填充（支持 OpenAI 兼容 + 腾讯原生两种模式）
 * 3. 测试 API 连接
 * 4. Toast 反馈
 */

document.addEventListener('DOMContentLoaded', async () => {
  // ============================================================
  // DOM 元素
  // ============================================================

  // OpenAI 兼容模式字段
  const openaiFields = document.getElementById('openaiFields');
  const apiBaseUrlInput = document.getElementById('apiBaseUrl');
  const apiKeyInput = document.getElementById('apiKey');
  const modelNameInput = document.getElementById('modelName');

  // 腾讯原生模式字段
  const tencentFields = document.getElementById('tencentFields');
  const tencentSecretIdInput = document.getElementById('tencentSecretId');
  const tencentSecretKeyInput = document.getElementById('tencentSecretKey');
  const tencentModelNameInput = document.getElementById('tencentModelName');

  // 共享
  const customPromptInput = document.getElementById('customPrompt');
  const modeIndicator = document.getElementById('modeIndicator');
  const testBtn = document.getElementById('testBtn');
  const saveBtn = document.getElementById('saveBtn');
  const toastEl = document.getElementById('toast');
  const presetBtns = document.querySelectorAll('.preset-btn');

  // 当前 API 模式
  let currentMode = 'openai';

  // ============================================================
  // Toast 通知
  // ============================================================

  let toastTimer = null;

  function showToast(message, type = 'info') {
    clearTimeout(toastTimer);
    toastEl.textContent = message;
    toastEl.className = 'toast ' + type;

    // 强制重排以触发动画
    void toastEl.offsetWidth;
    toastEl.classList.add('show');

    toastTimer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 3000);
  }

  // ============================================================
  // 模式切换
  // ============================================================

  function switchMode(mode) {
    currentMode = mode;

    if (mode === 'tencent') {
      openaiFields.style.display = 'none';
      tencentFields.style.display = 'block';
      modeIndicator.style.display = 'block';
      modeIndicator.style.background = '#eff6ff';
      modeIndicator.style.color = '#2563eb';
      modeIndicator.style.border = '1px solid #bfdbfe';
      modeIndicator.textContent = '当前模式：腾讯混元翻译（原生 API）';
    } else {
      openaiFields.style.display = 'block';
      tencentFields.style.display = 'none';
      modeIndicator.style.display = 'block';
      modeIndicator.style.background = '#f0fdf4';
      modeIndicator.style.color = '#16a34a';
      modeIndicator.style.border = '1px solid #bbf7d0';
      modeIndicator.textContent = '当前模式：OpenAI 兼容 API';
    }
  }

  // ============================================================
  // 加载已保存的配置
  // ============================================================

  async function loadConfig() {
    const config = await chrome.storage.local.get([
      'apiMode',
      'apiBaseUrl',
      'apiKey',
      'modelName',
      'customPrompt',
      'tencentSecretId',
      'tencentSecretKey'
    ]);

    // 设置模式
    currentMode = config.apiMode || 'openai';
    switchMode(currentMode);

    // OpenAI 字段
    if (config.apiBaseUrl) apiBaseUrlInput.value = config.apiBaseUrl;
    if (config.apiKey) apiKeyInput.value = config.apiKey;
    if (config.modelName && currentMode === 'openai') modelNameInput.value = config.modelName;

    // 腾讯字段
    if (config.tencentSecretId) tencentSecretIdInput.value = config.tencentSecretId;
    if (config.tencentSecretKey) tencentSecretKeyInput.value = config.tencentSecretKey;
    if (config.modelName && currentMode === 'tencent') tencentModelNameInput.value = config.modelName;

    // 共享字段
    if (config.customPrompt) customPromptInput.value = config.customPrompt;
  }

  await loadConfig();

  // ============================================================
  // 预设按钮
  // ============================================================

  presetBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const provider = btn.getAttribute('data-provider');
      const url = btn.getAttribute('data-url');
      const model = btn.getAttribute('data-model');

      if (provider === 'tencent') {
        // 切换到腾讯原生模式
        switchMode('tencent');
        if (model) tencentModelNameInput.value = model;
        showToast('已切换到混元翻译模式，请填写 SecretId 和 SecretKey', 'info');
      } else {
        // 切换到 OpenAI 兼容模式
        switchMode('openai');
        if (url) apiBaseUrlInput.value = url;
        if (model) modelNameInput.value = model;
        showToast('已选择 ' + btn.textContent + ' 预设，请填写 API Key', 'info');
      }

      // 高亮选中的预设
      presetBtns.forEach(b => {
        b.style.borderColor = '#e5e7eb';
        b.style.color = '#4b5563';
        b.style.background = 'white';
      });
      if (provider === 'tencent') {
        btn.style.borderColor = '#2563eb';
        btn.style.color = '#1d4ed8';
        btn.style.background = '#dbeafe';
      } else {
        btn.style.borderColor = '#6366f1';
        btn.style.color = '#6366f1';
        btn.style.background = '#f5f3ff';
      }
    });
  });

  // ============================================================
  // 表单验证
  // ============================================================

  function validateForm() {
    if (currentMode === 'tencent') {
      const secretId = tencentSecretIdInput.value.trim();
      const secretKey = tencentSecretKeyInput.value.trim();
      const model = tencentModelNameInput.value.trim();

      if (!secretId) {
        showToast('请填写腾讯云 SecretId', 'error');
        tencentSecretIdInput.focus();
        return false;
      }
      if (!secretKey) {
        showToast('请填写腾讯云 SecretKey', 'error');
        tencentSecretKeyInput.focus();
        return false;
      }
      if (!model) {
        showToast('请填写模型名称', 'error');
        tencentModelNameInput.focus();
        return false;
      }
      return true;
    }

    // OpenAI 兼容模式验证
    const baseUrl = apiBaseUrlInput.value.trim();
    const apiKey = apiKeyInput.value.trim();
    const model = modelNameInput.value.trim();

    if (!baseUrl) {
      showToast('请填写 API Base URL', 'error');
      apiBaseUrlInput.focus();
      return false;
    }

    try {
      new URL(baseUrl);
    } catch {
      showToast('API Base URL 格式无效，请输入完整 URL（如 https://api.openai.com）', 'error');
      apiBaseUrlInput.focus();
      return false;
    }

    if (!apiKey) {
      showToast('请填写 API Key', 'error');
      apiKeyInput.focus();
      return false;
    }

    if (!model) {
      showToast('请填写模型名称', 'error');
      modelNameInput.focus();
      return false;
    }

    return true;
  }

  // ============================================================
  // 构建保存数据
  // ============================================================

  function buildSaveData() {
    const data = {
      apiMode: currentMode,
      customPrompt: customPromptInput.value.trim()
    };

    if (currentMode === 'tencent') {
      data.tencentSecretId = tencentSecretIdInput.value.trim();
      data.tencentSecretKey = tencentSecretKeyInput.value.trim();
      data.modelName = tencentModelNameInput.value.trim();
    } else {
      data.apiBaseUrl = apiBaseUrlInput.value.trim();
      data.apiKey = apiKeyInput.value.trim();
      data.modelName = modelNameInput.value.trim();
    }

    return data;
  }

  // ============================================================
  // 保存设置
  // ============================================================

  saveBtn.addEventListener('click', async () => {
    if (!validateForm()) return;

    saveBtn.disabled = true;
    saveBtn.textContent = '保存中...';

    try {
      await chrome.storage.local.set(buildSaveData());
      showToast('设置已保存', 'success');
    } catch (err) {
      showToast('保存失败: ' + err.message, 'error');
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = '保存设置';
    }
  });

  // ============================================================
  // 测试连接
  // ============================================================

  testBtn.addEventListener('click', async () => {
    if (!validateForm()) return;

    testBtn.disabled = true;
    saveBtn.disabled = true;
    testBtn.textContent = '测试中...';

    // 先临时保存配置（测试需要从 storage 读取）
    await chrome.storage.local.set(buildSaveData());

    try {
      const response = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type: 'TEST_API' }, (res) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          if (!res) {
            reject(new Error('未收到响应，请确保扩展已正确加载'));
            return;
          }
          if (!res.success) {
            reject(new Error(res.error));
            return;
          }
          resolve(res.result);
        });
      });

      showToast('连接成功！翻译结果: "' + response.slice(0, 50) + '"', 'success');
    } catch (err) {
      showToast('连接失败: ' + err.message, 'error');
    } finally {
      testBtn.disabled = false;
      saveBtn.disabled = false;
      testBtn.textContent = '测试连接';
    }
  });

  // ============================================================
  // 快捷键支持
  // ============================================================

  document.addEventListener('keydown', (e) => {
    // Ctrl+S / Cmd+S 保存
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      saveBtn.click();
    }
    // Ctrl+Enter 测试
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      testBtn.click();
    }
  });
});
