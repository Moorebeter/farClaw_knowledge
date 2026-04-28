const BASE = '/api';

function extractStreamContent(parsed) {
  return (
    parsed?.choices?.[0]?.delta?.content
    ?? parsed?.choices?.[0]?.message?.content
    ?? parsed?.answer
    ?? parsed?.content
    ?? ''
  );
}

export async function chat(messages, system = '') {
  const res = await fetch(`${BASE}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, system }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || '请求失败');
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? '';
}

export async function chatStream(messages, system = '', onChunk, onDone, onError) {
  try {
    const res = await fetch(`${BASE}/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages, system }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(text || res.statusText);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') {
          await reader.cancel().catch(() => {});
          onDone();
          return;
        }
        try {
          const parsed = JSON.parse(payload);
          if (parsed.error) { onError(new Error(parsed.error)); return; }
          const content = extractStreamContent(parsed);
          if (content) onChunk(content);
        } catch (e) {
          const msg = String(e?.message || '');
          if (!msg.includes('Unexpected end of JSON') && !msg.includes('Unexpected token')) {
            console.warn('[sse parse]', msg);
          }
        }
      }
    }
    await reader.cancel().catch(() => {});
    onDone();
  } catch (err) {
    onError(err);
  }
}

export async function qaStream(messages, onChunk, onDone, onError) {
  try {
    const res = await fetch(`${BASE}/qa/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(text || res.statusText);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') {
          await reader.cancel().catch(() => {});
          onDone();
          return;
        }
        try {
          const parsed = JSON.parse(payload);
          if (parsed.error) { onError(new Error(parsed.error)); return; }
          const content = extractStreamContent(parsed);
          if (content) onChunk(content);
        } catch (e) {
          const msg = String(e?.message || '');
          if (!msg.includes('Unexpected end of JSON') && !msg.includes('Unexpected token')) {
            console.warn('[sse parse]', msg);
          }
        }
      }
    }
    await reader.cancel().catch(() => {});
    onDone();
  } catch (err) {
    onError(err);
  }
}
