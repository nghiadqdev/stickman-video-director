/**
 * OpenAI-compatible chat client. Works with DeepSeek, OpenAI, Groq, OpenRouter,
 * Ollama (/v1) and any other compatible endpoint.
 */
import { loadEnv } from './env.mjs';
import { StudioError } from './util.mjs';

loadEnv();

export function aiSettings() {
  return {
    baseUrl: (process.env.AI_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, ''),
    model: process.env.AI_MODEL || 'deepseek-chat',
    apiKey: process.env.AI_API_KEY || '',
    timeout: Number(process.env.AI_TIMEOUT_MS || 180000),
    maxRepairs: Math.max(0, Number(process.env.AI_MAX_REPAIRS ?? 2)),
  };
}

export function aiReady() {
  const { apiKey, baseUrl } = aiSettings();
  if (apiKey) return true;
  // Local servers (Ollama/LM Studio) may not need a key.
  try {
    const host = new URL(baseUrl).hostname;
    return ['127.0.0.1', 'localhost', '::1'].includes(host);
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function chat({ messages, temperature = 0.25, maxTokens = 6000, json = false, signal }) {
  const settings = aiSettings();
  if (!aiReady()) {
    throw new StudioError('E-AI-01', 'Chưa cấu hình AI_API_KEY.', {
      fix: 'Tạo file .env từ .env.example và điền AI_API_KEY (DeepSeek).',
    });
  }
  const url = `${settings.baseUrl}/chat/completions`;
  let lastError;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: settings.model,
          messages,
          temperature,
          max_tokens: maxTokens,
          ...(json ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: signal || AbortSignal.timeout(settings.timeout),
      });

      if (!response.ok) {
        const body = (await response.text()).slice(0, 800);
        if (response.status === 401) {
          throw new StudioError('E-AI-02', 'API key bị từ chối (401).', { fix: 'Kiểm tra AI_API_KEY trong .env.' });
        }
        if (response.status === 402) {
          throw new StudioError('E-AI-03', 'Tài khoản AI hết số dư (402).', { fix: 'Nạp thêm credit cho DeepSeek.' });
        }
        if (response.status === 429) {
          lastError = new StudioError('E-AI-04', 'AI đang bị giới hạn tốc độ (429).', { body });
          await sleep(1500 * 2 ** attempt);
          continue;
        }
        if (response.status >= 500) {
          lastError = new StudioError('E-AI-05', `AI trả lỗi máy chủ (${response.status}).`, { body });
          await sleep(1200 * 2 ** attempt);
          continue;
        }
        throw new StudioError('E-AI-06', `AI từ chối yêu cầu (${response.status}).`, { body });
      }

      const data = await response.json();
      const content = data?.choices?.[0]?.message?.content;
      if (!content) throw new StudioError('E-AI-07', 'AI trả về nội dung rỗng.');
      return {
        content,
        usage: data.usage || null,
        model: data.model || settings.model,
      };
    } catch (error) {
      if (error instanceof StudioError && !['E-AI-04', 'E-AI-05'].includes(error.code)) throw error;
      if (error.name === 'TimeoutError' || error.name === 'AbortError') {
        throw new StudioError('E-AI-08', 'AI không phản hồi kịp.', { fix: 'Thử lại hoặc tăng AI_TIMEOUT_MS.' });
      }
      lastError = error;
      await sleep(1000 * 2 ** attempt);
    }
  }
  throw lastError instanceof StudioError
    ? lastError
    : new StudioError('E-AI-09', `Không gọi được AI: ${lastError?.message || 'lỗi mạng'}`);
}

export async function chatJson(options) {
  const result = await chat({ ...options, json: true });
  try {
    return { ...result, data: JSON.parse(result.content) };
  } catch {
    throw new StudioError('E-AI-10', 'AI trả JSON không hợp lệ.', { raw: result.content.slice(0, 500) });
  }
}
