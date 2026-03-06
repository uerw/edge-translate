/**
 * Background Service Worker
 * 职责：
 * 1. 管理翻译开关状态
 * 2. 作为 AI API 代理（解决 CORS 问题）
 * 3. 处理来自 content script 和 popup 的消息
 */

// ============================================================
// 状态管理
// ============================================================

// 每个 tab 的翻译状态
const tabStates = new Map();

function getTabState(tabId) {
  return tabStates.get(tabId) || { enabled: false };
}

function setTabState(tabId, state) {
  tabStates.set(tabId, state);
  updateBadge(tabId, state.enabled);
}

function updateBadge(tabId, enabled) {
  chrome.action.setBadgeText({
    tabId,
    text: enabled ? 'ON' : ''
  });
  chrome.action.setBadgeBackgroundColor({
    tabId,
    color: enabled ? '#4CAF50' : '#999'
  });
}

// tab 关闭时清理
chrome.tabs.onRemoved.addListener((tabId) => {
  tabStates.delete(tabId);
});

// ============================================================
// API 调用（核心翻译逻辑）
// ============================================================

async function getApiConfig() {
  const result = await chrome.storage.local.get([
    'apiMode',
    'apiBaseUrl',
    'apiKey',
    'modelName',
    'customPrompt',
    'tencentSecretId',
    'tencentSecretKey'
  ]);
  return {
    mode: result.apiMode || 'openai',
    baseUrl: result.apiBaseUrl || '',
    apiKey: result.apiKey || '',
    model: result.modelName || '',
    customPrompt: result.customPrompt || '',
    secretId: result.tencentSecretId || '',
    secretKey: result.tencentSecretKey || ''
  };
}

function buildSystemPrompt(customPrompt) {
  if (customPrompt && customPrompt.trim()) {
    return customPrompt.trim();
  }
  return `你是一个专业翻译引擎。用户会发送一段或多段外语文本，你需要将每段翻译成中文。

规则：
1. 只输出翻译结果，不要解释、不要添加任何额外内容
2. 保持原文的段落结构，每段翻译对应原文的一段
3. 用 ||| 分隔每段翻译（如果有多段）
4. 翻译要自然流畅，符合中文表达习惯
5. 如果原文已经是中文，原样返回`;
}

async function callTranslateAPI(texts) {
  const config = await getApiConfig();

  if (!config.baseUrl || !config.apiKey || !config.model) {
    throw new Error('请先在设置页面配置 API 信息（Base URL、API Key、模型名称）');
  }

  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const url = `${baseUrl}/v1/chat/completions`;

  const userContent = texts.length === 1
    ? texts[0]
    : texts.map((t, i) => `[段落${i + 1}]\n${t}`).join('\n\n');

  const body = {
    model: config.model,
    messages: [
      { role: 'system', content: buildSystemPrompt(config.customPrompt) },
      { role: 'user', content: userContent }
    ],
    temperature: 0.3,
    stream: false
  };

  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${config.apiKey}`
  };

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    if (response.status === 401) {
      throw new Error('API Key 无效，请检查设置');
    }
    if (response.status === 429) {
      throw new Error('API 请求频率超限，请稍后重试');
    }
    throw new Error(`API 请求失败 (${response.status}): ${errText.slice(0, 200)}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content || '';
  return content;
}

// ============================================================
// 腾讯云 TC3-HMAC-SHA256 签名（Web Crypto API）
// ============================================================

async function sha256Hex(str) {
  const buf = new TextEncoder().encode(str);
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hmacSha256Bytes(keyBytes, msg) {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    new TextEncoder().encode(msg)
  );
  return new Uint8Array(sig);
}

async function hmacSha256Hex(keyBytes, msg) {
  const bytes = await hmacSha256Bytes(keyBytes, msg);
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

async function buildTencentAuthorization(secretId, secretKey, payload) {
  const host = 'hunyuan.tencentcloudapi.com';
  const service = 'hunyuan';
  const algorithm = 'TC3-HMAC-SHA256';

  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);

  // 步骤 1：拼接规范请求串
  const contentType = 'application/json; charset=utf-8';
  const canonicalHeaders = 'content-type:' + contentType + '\n' + 'host:' + host + '\n';
  const signedHeaders = 'content-type;host';
  const hashedPayload = await sha256Hex(payload);

  const canonicalRequest = [
    'POST', '/', '', canonicalHeaders, signedHeaders, hashedPayload
  ].join('\n');

  // 步骤 2：拼接待签名字符串
  const credentialScope = date + '/' + service + '/tc3_request';
  const hashedCanonicalRequest = await sha256Hex(canonicalRequest);
  const stringToSign = [
    algorithm, String(timestamp), credentialScope, hashedCanonicalRequest
  ].join('\n');

  // 步骤 3：计算签名
  const secretKeyBytes = new TextEncoder().encode('TC3' + secretKey);
  const secretDate = await hmacSha256Bytes(secretKeyBytes, date);
  const secretService = await hmacSha256Bytes(secretDate, service);
  const secretSigning = await hmacSha256Bytes(secretService, 'tc3_request');
  const signature = await hmacSha256Hex(secretSigning, stringToSign);

  // 步骤 4：拼接 Authorization
  const authorization = algorithm + ' Credential=' + secretId + '/' + credentialScope
    + ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;

  return { authorization, timestamp: String(timestamp) };
}

// ============================================================
// 腾讯混元 ChatTranslations 原生 API
// ============================================================

async function callTencentTranslateAPI(texts) {
  const config = await getApiConfig();

  if (!config.secretId || !config.secretKey) {
    throw new Error('请先在设置页面配置腾讯云 SecretId 和 SecretKey');
  }

  const model = config.model || 'hunyuan-translation';
  const url = 'https://hunyuan.tencentcloudapi.com/';
  const host = 'hunyuan.tencentcloudapi.com';
  const action = 'ChatTranslations';
  const version = '2023-09-01';
  const contentType = 'application/json; charset=utf-8';

  // ChatTranslations 每次只翻译一段，并行处理（限制并发 5）
  const CONCURRENCY = 5;
  const results = new Array(texts.length).fill('');

  async function translateOne(text, index) {
    const bodyObj = { Model: model, Stream: false, Text: text, Target: 'zh' };
    const bodyStr = JSON.stringify(bodyObj);

    const { authorization, timestamp } =
      await buildTencentAuthorization(config.secretId, config.secretKey, bodyStr);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        'Host': host,
        'X-TC-Action': action,
        'X-TC-Version': version,
        'X-TC-Timestamp': timestamp,
        'Authorization': authorization
      },
      body: bodyStr
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      if (response.status === 401) {
        throw new Error('SecretId/SecretKey 无效，请检查腾讯云密钥设置');
      }
      throw new Error('腾讯 API 请求失败 (' + response.status + '): ' + errText.slice(0, 200));
    }

    const data = await response.json();

    if (data.Response && data.Response.Error) {
      const err = data.Response.Error;
      throw new Error('腾讯 API 错误 [' + err.Code + ']: ' + err.Message);
    }

    results[index] = data.Response?.Choices?.[0]?.Message?.Content || '';
  }

  for (let i = 0; i < texts.length; i += CONCURRENCY) {
    const batch = texts.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map((text, j) => translateOne(text, i + j)));
  }

  return results;
}

// ============================================================
// 批量翻译（统一入口，自动路由）
// ============================================================

/**
 * 批量翻译：根据 apiMode 自动选择 API
 * 返回翻译结果数组，与输入一一对应
 */
async function translateBatch(texts) {
  if (texts.length === 0) return [];

  const config = await getApiConfig();

  // 腾讯原生模式
  if (config.mode === 'tencent') {
    return callTencentTranslateAPI(texts);
  }

  // OpenAI 兼容模式
  const result = await callTranslateAPI(texts);

  if (texts.length === 1) {
    return [result.trim()];
  }

  // 尝试用 ||| 分割
  let parts = result.split('|||').map(s => s.trim()).filter(Boolean);

  // 如果分割数量不匹配，尝试用 [段落N] 格式分割
  if (parts.length !== texts.length) {
    const regex = /\[段落\d+\]\s*/g;
    parts = result.split(regex).map(s => s.trim()).filter(Boolean);
  }

  // 如果还是不匹配，尝试用双换行分割
  if (parts.length !== texts.length) {
    parts = result.split(/\n\n+/).map(s => s.trim()).filter(Boolean);
  }

  // 如果依然不匹配，把整个结果作为第一段，其余用空字符串填充
  if (parts.length !== texts.length) {
    const padded = [];
    for (let i = 0; i < texts.length; i++) {
      padded.push(parts[i] || result);
    }
    return padded;
  }

  return parts;
}

// ============================================================
// 消息处理
// ============================================================

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab?.id || message.tabId;

  switch (message.type) {
    case 'GET_STATE': {
      sendResponse({ enabled: getTabState(tabId).enabled });
      return false;
    }

    case 'TOGGLE_TRANSLATE': {
      const currentState = getTabState(tabId);
      const newEnabled = !currentState.enabled;
      setTabState(tabId, { enabled: newEnabled });
      sendResponse({ enabled: newEnabled });

      // 通知 content script 状态变化
      if (tabId) {
        chrome.tabs.sendMessage(tabId, {
          type: 'STATE_CHANGED',
          enabled: newEnabled
        }).catch(async () => {
          // content script 未注入（扩展重载后已打开的标签页），手动注入
          try {
            await chrome.scripting.insertCSS({ target: { tabId }, files: ['styles.css'] });
            await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
            // 注入成功后再发一次状态变更
            chrome.tabs.sendMessage(tabId, {
              type: 'STATE_CHANGED',
              enabled: newEnabled
            }).catch(() => {});
          } catch (e) {
            // 某些页面（如 chrome:// 页面）无法注入，忽略
          }
        });
      }
      return false;
    }

    case 'TRANSLATE_BATCH': {
      // 异步翻译
      translateBatch(message.texts)
        .then(translations => sendResponse({ success: true, translations }))
        .catch(error => sendResponse({ success: false, error: error.message }));
      return true; // 异步 sendResponse
    }

    case 'TEST_API': {
      // 测试 API 连接（根据模式自动路由）
      translateBatch(['Hello, world!'])
        .then(results => sendResponse({ success: true, result: results[0] || '' }))
        .catch(error => sendResponse({ success: false, error: error.message }));
      return true;
    }

    default:
      return false;
  }
});
