import express from 'express';
import cors from 'cors';
import fetch from 'node-fetch';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');

const app = express();
const PORT = 3001;

const HERMES_URL = 'http://172.16.20.12:31378/hermes/v1/chat/completions';
const HERMES_TOKEN = 'hermes_engine';
const HERMES_MODEL = 'hermes-agent';

const KB_BASE_URL = 'http://10.18.61.35:47861';
const KB_PRESETS = {
  research: { label: '研报知识库', defaultName: 'yb' },
  admin: { label: '行政知识库', defaultName: 'zx' },
  // data: { label: '数据知识库', defaultName: 'data' },
};
const KB_FALLBACK_NAME = 'research';

// 本地文件路径映射（KB 挂了时兜底用）
const LOCAL_FILES_DIR = path.resolve('D:/Zuri_project/farClaw/KnowledgeDB2');
const LOCAL_KB_FILES = {
  research: ['pingan.pdf', 'ningde.pdf', 'gree.pdf', 'byd.pdf'],
  office: ['AMS（薪资协议）操作手册.pdf'],
  data: ['purchase_demo.xlsx'],
};

// 解析后的文档块缓存（进程内）
const localChunkCache = {};

async function parsePdf(filePath) {
  const buf = await fs.promises.readFile(filePath);
  // Use lib directly to skip pdf-parse's internal test-file check on require
  const pdfParse = require('pdf-parse/lib/pdf-parse.js');
  const data = await pdfParse(buf);
  return data.text;
}

function parseXlsx(filePath) {
  const wb = XLSX.readFile(filePath);
  const lines = [];
  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    lines.push(`【Sheet: ${sheetName}】`);
    for (const row of rows) {
      lines.push(Object.entries(row).map(([k, v]) => `${k}: ${v}`).join(' | '));
    }
  }
  return lines.join('\n');
}

function chunkText(text, size = 600, overlap = 80) {
  const chunks = [];
  let i = 0;
  while (i < text.length) {
    chunks.push(text.slice(i, i + size));
    i += size - overlap;
  }
  return chunks;
}

async function getLocalChunks(kbName) {
  if (localChunkCache[kbName]) return localChunkCache[kbName];
  const files = LOCAL_KB_FILES[kbName] || [];
  const allChunks = [];
  for (const fname of files) {
    const fpath = path.join(LOCAL_FILES_DIR, fname);
    if (!fs.existsSync(fpath)) {
      console.log('[local]', fname, 'not found, skip');
      continue;
    }
    try {
      let text = '';
      if (fname.endsWith('.pdf')) text = await parsePdf(fpath);
      else if (fname.endsWith('.xlsx') || fname.endsWith('.xls')) text = parseXlsx(fpath);
      const chunks = chunkText(text);
      chunks.forEach((c, i) => allChunks.push({ content: c, source: fname, idx: i }));
      console.log('[local] parsed', fname, chunks.length, 'chunks');
    } catch (e) {
      console.error('[local] parse error', fname, e.message);
    }
  }
  localChunkCache[kbName] = allChunks;
  return allChunks;
}

function localKeywordSearch(query, chunks, topK = 5) {
  const terms = new Set();
  // 英文单词（长度>1）
  for (const w of query.replace(/[^a-zA-Z0-9]/g, ' ').split(/\s+/)) {
    if (w.length > 1) terms.add(w.toLowerCase());
  }
  // 中文 bigrams（相邻两字）
  const zh = query.replace(/[^一-龥]/g, '');
  for (let i = 0; i < zh.length - 1; i++) terms.add(zh.slice(i, i + 2));

  if (!terms.size) return chunks.slice(0, topK);

  return chunks
    .map(c => {
      const lower = c.content.toLowerCase();
      const score = [...terms].reduce((s, w) => s + (lower.split(w).length - 1), 0);
      return { ...c, score };
    })
    .filter(c => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

async function localFallbackSearch(query, kbName, topK = 5) {
  console.log('[local fallback] kbName=', kbName, 'query=', query.slice(0, 80));
  const chunks = await getLocalChunks(kbName);
  if (!chunks.length) return { error: '本地文件未找到或解析失败', docs: [] };
  const hits = localKeywordSearch(query, chunks, topK);
  console.log('[local fallback] hits=', hits.length);
  return {
    local_fallback: true,
    source_documents: hits.map(h => ({
      page_content: h.content,
      metadata: { source: h.source },
    })),
  };
}

app.use(cors());
app.use(express.json({ limit: '10mb' }));

function safeJsonParse(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: null };
  }
}

function writeSseChunk(res, deltaContent) {
  res.write(
    `data: ${JSON.stringify({
      id: `local-${Date.now()}`,
      object: 'chat.completion.chunk',
      created: Math.floor(Date.now() / 1000),
      model: HERMES_MODEL,
      choices: [{ index: 0, delta: { content: String(deltaContent || '') }, finish_reason: null }],
    })}\n\n`,
  );
}

function consumeKbSse(stream, { timeoutMs = 25000 } = {}) {
  // KB streams answer in many small chunks: {"answer":"片段"}, then ends with {"docs":[...]}
  // We must accumulate all answer fragments and merge with the final docs event.
  return new Promise((resolve, reject) => {
    let buffer = '';
    let accAnswer = '';
    let lastDocs = null;
    let settled = false;
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('KB SSE 超时'));
    }, timeoutMs);

    function cleanup() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.off('error', onError);
      stream.off('close', onClose);
    }

    function buildResult() {
      const result = {};
      if (accAnswer) result.answer = accAnswer;
      if (lastDocs) Object.assign(result, lastDocs);
      return result;
    }

    function onData(chunk) {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload) continue;
        if (payload === '[DONE]') {
          cleanup();
          resolve(buildResult());
          return;
        }
        const parsed = safeJsonParse(payload);
        if (!parsed.ok) continue;
        // Accumulate answer fragments (streaming) or full answer (non-streaming)
        if (typeof parsed.value.answer === 'string') {
          accAnswer += parsed.value.answer;
        }
        // Capture docs regardless — a single chunk may carry both answer + docs
        if (parsed.value.docs !== undefined || parsed.value.source_documents !== undefined) {
          lastDocs = parsed.value;
        }
      }
    }

    function onEnd() { cleanup(); resolve(buildResult()); }
    function onClose() { cleanup(); resolve(buildResult()); }
    function onError(err) {
      if (accAnswer || lastDocs) { cleanup(); resolve(buildResult()); return; }
      cleanup();
      reject(err);
    }

    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('close', onClose);
    stream.on('error', onError);
  });
}

async function hermesChat({ messages, stream, signal }) {
  const upstream = await fetch(HERMES_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${HERMES_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: HERMES_MODEL, messages, stream }),
    ...(signal ? { signal } : {}),
  });
  return upstream;
}

// 本地关键词路由（Hermes 不可用时兜底）
function keywordRoute(text) {
  const t = text.toLowerCase();
  // data 优先：xlsx/表格/明细/数据统计类，且"采购数据/采购单/采购表"也归 data
  if (/xlsx|xls|表格|明细|字段|统计|采购数据|采购单|采购表|供应商|订单|purchase/.test(t)) return { category: 'data', rewrittenQuery: text };
  // admin：行政制度/审批流程/薪资，不含"采购数据"相关
  if (/审批|流程|制度|薪资|报销|入职|行政|操作手册|谁审批/.test(t)) return { category: 'admin', rewrittenQuery: text };
  return { category: 'research', rewrittenQuery: text };
}

// 带超时的 Hermes 路由调用，失败自动降级为关键词路由
async function resolveRoute(userText, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const routerSystem = `你是"知识库路由器"。你必须只输出一段 JSON（不要输出其它任何文本）。\n\n可选 knowledge_base_category:\n- "research": 研报/财报/年报/公告/券商研报（公司财务指标、年报问答）\n- "admin": 行政制度/流程/采购/审批/薪资/操作手册（包含"谁审批/流程/制度/采购/薪资/报销/入职"等关键词优先选 admin）\n- "data": 表格/Excel/订单/采购数据/明细（包含"表格/Excel/明细/字段/列/行/统计"等关键词优先选 data）\n\n输出 JSON Schema:\n{\n  \"knowledge_base_category\": \"research|admin|data\",\n  \"rewritten_query\": \"用于知识库检索的查询语句（中文）\",\n  \"reason\": \"一句话理由\"\n}\n\n规则：\n- 只输出 JSON。\n- 不确定时才选 research。`;
    const routerUpstream = await hermesChat({
      messages: [{ role: 'system', content: routerSystem }, { role: 'user', content: userText }],
      stream: false,
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!routerUpstream.ok) return keywordRoute(userText);
    const routerData = await routerUpstream.json();
    const routerText = routerData?.choices?.[0]?.message?.content ?? '';
    const parsed = safeJsonParse(routerText);
    if (!parsed.ok) return keywordRoute(userText);
    return {
      category: parsed.value?.knowledge_base_category || 'research',
      rewrittenQuery: parsed.value?.rewritten_query || userText,
    };
  } catch {
    clearTimeout(timer);
    console.log('[route] Hermes 路由超时/失败，降级为关键词路由');
    return keywordRoute(userText);
  }
}

// 用 search_docs 接口直接检索文档片段（不走 LLM 生成回答）
async function kbSearch(query, kbName) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const upstream = await fetch(`${KB_BASE_URL}/knowledge_base/search_docs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        knowledge_base_name: kbName,
        user_name: '2345',
        search_type: 'mix',
        top_k: 5,
        score_threshold: 0.5,
        file_name: '',
        metadata: {},
      }),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!upstream.ok) {
      const text = await upstream.text().catch(() => '');
      throw new Error(text || `search_docs failed: ${upstream.status}`);
    }
    return await upstream.json();
  } catch (e) {
    clearTimeout(timeout);
    throw e;
  }
}

// KB 检索 + 本地文件兜底
async function kbChatWithFallback(query, kbName, onStatus) {
  let kbResp = null;
  try {
    kbResp = await kbSearch(query, kbName);
  } catch (e) {
    kbResp = null;
    console.log('[kbChatWithFallback] search_docs 失败:', e.message);
  }

  // search_docs 返回 { result: [[{entity:{source,text}}, ...]] } (嵌套数组)
  function hasRealContent(resp) {
    if (!resp || resp.error) return false;
    const results = (resp.result ?? []).flat();
    return results.some(r => (r?.entity?.text ?? '').length > 20);
  }

  if (hasRealContent(kbResp)) return kbResp;

  // KB 无效 → 本地文件兜底
  console.log('[kbChatWithFallback] KB 无有效结果，切换本地文件检索');
  if (onStatus) onStatus('知识库服务暂不可用，正在从本地文件检索…\n');
  return localFallbackSearch(query, kbName);
}

async function listKnowledgeBases() {
  const upstream = await fetch(`${KB_BASE_URL}/knowledge_base/list_knowledge_bases`, { method: 'GET' });
  if (!upstream.ok) {
    const text = await upstream.text();
    throw new Error(text || `list_knowledge_bases failed: ${upstream.status}`);
  }
  return upstream.json();
}

function normalizeKbNames(listResp) {
  if (!listResp) return [];
  if (Array.isArray(listResp)) return listResp.map(String);
  if (Array.isArray(listResp.data)) return listResp.data.map(String);
  if (Array.isArray(listResp.knowledge_bases)) return listResp.knowledge_bases.map(String);
  return [];
}

async function resolveKbName(category) {
  const preset = KB_PRESETS[category] || KB_PRESETS.research;
  const listResp = await listKnowledgeBases().catch(() => null);
  const names = normalizeKbNames(listResp);
  if (names.includes(preset.defaultName)) return preset.defaultName;
  const nameByLabel = names.find((n) => n === preset.label);
  if (nameByLabel) return nameByLabel;
  if (names.includes(KB_FALLBACK_NAME)) return KB_FALLBACK_NAME;
  if (names.length > 0) return names[0];
  return preset.defaultName;
}

function extractSources(kbResp) {
  if (!kbResp) return [];
  // search_docs format: { result: [[{entity:{source, text}}, ...]] } (nested array)
  if (Array.isArray(kbResp.result)) {
    const seen = new Set();
    return kbResp.result.flat()
      .map(r => r?.entity?.source ?? '')
      .filter(s => s && !seen.has(s) && seen.add(s))
      .slice(0, 10);
  }
  // local fallback format: { source_documents: [{metadata:{source}}] }
  if (Array.isArray(kbResp.source_documents)) {
    const seen = new Set();
    return kbResp.source_documents
      .map(d => d?.metadata?.source ?? d?.source ?? '')
      .filter(s => s && !seen.has(s) && seen.add(s))
      .slice(0, 10);
  }
  return [];
}

async function kbChat({
  query,
  knowledge_base_name,
  top_k = 3,
  score_threshold = 0.5,
  history = [],
  file_list = [],
  user_name = '2345',
  stream = false,
  web_search = false,
  model_name = 'chatglm3-api',
  model_id = 'deepseek-v3',
  temperature = 0.2,
  max_tokens = 0,
  prompt_name = 'default',
}) {
  // 始终用 stream=true 避免 KB 服务器过早关闭连接 (Premature close)
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  const upstream = await fetch(`${KB_BASE_URL}/chat/knowledge_base_chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      knowledge_base_name,
      top_k,
      score_threshold,
      history,
      file_list,
      user_name,
      stream: false,
      web_search,
      model_name,
      model_id,
      temperature,
      max_tokens,
      prompt_name,
    }),
    signal: controller.signal,
  });
  clearTimeout(timeout);
  if (!upstream.ok) {
    const text = await upstream.text().catch(() => '');
    throw new Error(text || `knowledge_base_chat failed: ${upstream.status}`);
  }
  const contentType = upstream.headers.get('content-type') || '';
  console.log('[kbChat]', 'content-type=', contentType, 'status=', upstream.status);
  if (contentType.includes('text/event-stream')) {
    console.log('[kbChat] consuming as SSE');
    const result = await consumeKbSse(upstream.body, { timeoutMs: 25000 });
    console.log('[kbChat] SSE result keys=', Object.keys(result || {}));
    return result;
  }
  // 非 SSE 响应兜底
  console.log('[kbChat] consuming as JSON');
  return upstream.json().catch(async () => {
    const text = await upstream.text().catch(() => '');
    const parsed = safeJsonParse(text);
    if (parsed.ok) return parsed.value;
    throw new Error(text || 'KB 返回无法解析');
  });
}

// OpenAI标准聊天接口（支持流式和非流式）
app.post('/v1/chat/completions', async (req, res) => {
  const { model, messages, stream = false, temperature, max_tokens, top_p, frequency_penalty, presence_penalty } = req.body;

  // 构建Hermes请求体
  const hermesBody = {
    model: model || HERMES_MODEL,
    messages: messages,
    stream: stream,
    ...(temperature !== undefined && { temperature }),
    ...(max_tokens !== undefined && { max_tokens }),
    ...(top_p !== undefined && { top_p }),
    ...(frequency_penalty !== undefined && { frequency_penalty }),
    ...(presence_penalty !== undefined && { presence_penalty }),
  };

  try {
    const upstream = await fetch(HERMES_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${HERMES_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(hermesBody),
    });

    if (!upstream.ok) {
      const text = await upstream.text();
      return res.status(upstream.status).json({ error: text });
    }

    if (stream) {
      // 流式响应
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();

      upstream.body.on('data', (chunk) => {
        res.write(chunk);
      });
      upstream.body.on('end', () => {
        res.write('data: [DONE]\n\n');
        res.end();
      });
      upstream.body.on('error', (err) => {
        console.error('[stream error]', err.message);
        res.end();
      });
    } else {
      // 非流式响应
      const data = await upstream.json();
      res.json(data);
    }
  } catch (err) {
    console.error('[chat]', err.message);
    if (stream) {
      res.write(`data: ${JSON.stringify({ error: '连接失败' })}\n\n`);
      res.end();
    } else {
      res.status(502).json({ error: '无法连接智能引擎，请检查网络配置。' });
    }
  }
});


app.get('/api/kb/list_knowledge_bases', async (_req, res) => {
  try {
    const data = await listKnowledgeBases();
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err.message || 'KB 服务不可用' });
  }
});

// 严格的KB查询接口 - 只接受 query 和 knowledge_base_name
app.post('/api/kb/query', async (req, res) => {
  try {
    const { query, knowledge_base_name } = req.body || {};
    
    // 参数验证
    if (!query || typeof query !== 'string' || query.trim().length === 0) {
      return res.status(400).json({ error: 'query 不能为空' });
    }
    if (!knowledge_base_name || typeof knowledge_base_name !== 'string') {
      return res.status(400).json({ error: 'knowledge_base_name 不能为空' });
    }
    
    // 使用严格封装的接口
    const data = await kbQuery(query.trim(), knowledge_base_name.trim());
    res.json(data);
  } catch (err) {
    console.error('[kb/query]', err.message);
    res.status(502).json({ error: err.message || 'KB 服务不可用' });
  }
});

// 保持原有接口兼容
app.post('/api/kb/chat', async (req, res) => {
  try {
    const data = await kbChat(req.body || {});
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err.message || 'KB 服务不可用' });
  }
});

app.post('/api/qa', async (req, res) => {
  const { messages } = req.body || {};
  const userText = Array.isArray(messages) ? messages.filter((m) => m?.role === 'user').at(-1)?.content : '';
  if (!userText) return res.status(400).json({ error: 'messages 不能为空' });

  try {
    console.log('[qa]', 'question=', String(userText).slice(0, 200));
    const { category, rewrittenQuery } = await resolveRoute(userText, 8000);
    const kbName = await resolveKbName(category);
    console.log('[qa]', 'route=', { category, kbName, rewrittenQuery: String(rewrittenQuery).slice(0, 200) });

    const kbResp = await kbChatWithFallback(rewrittenQuery, kbName);
    const sources = extractSources(kbResp);
    console.log('[qa]', 'kb=', { kbName, sourcesCount: sources.length });

    const thinkingContext = `1. 知识库：${kbName}（路由分类：${category}）\n2. 检索词：${rewrittenQuery}\n3. 已从”${sources.length > 0 ? sources.join('、') : '本地文件'}”中找到 ${sources.length} 条相关片段`;
    writeSseChunk(res, thinkingContext + '\n');
    const finalSystem = `你是企业智能文档助手。直接输出【回答】和【参考来源】两个区块，不要重复输出【思考过程】（已单独发送）。\n\n【回答】\n- 基于检索结果用中文给出准确回答，可用 Markdown\n- 只要引用到某条来源事实，必须在句末打索引标记，如 [1]、[2]\n\n【参考来源】\n- 逐条列出来源，格式：\n- [1] 来源A\n- 若没有来源信息，写”未返回来源信息”\n\n可用信息：\n- 用户问题: ${userText}\n- knowledge_base_name: ${kbName}\n- rewritten_query: ${rewrittenQuery}\n- 检索结果(JSON): ${JSON.stringify(kbResp)}\n- 来源列表: ${JSON.stringify(sources)}\n\n强约束：回答只能依据检索结果中出现的信息，不得编造。`;

    const finalUpstream = await hermesChat({
      messages: [{ role: 'system', content: finalSystem }, { role: 'user', content: userText }],
      stream: false,
    });
    if (!finalUpstream.ok) {
      const text = await finalUpstream.text();
      return res.status(finalUpstream.status).json({ error: text });
    }
    const data = await finalUpstream.json();
    res.json(data);
  } catch (err) {
    console.error('[qa]', err.message);
    res.status(502).json({ error: err.message || 'QA 服务不可用' });
  }
});

app.post('/api/qa/stream', async (req, res) => {
  const { messages } = req.body || {};
  const userText = Array.isArray(messages) ? messages.filter((m) => m?.role === 'user').at(-1)?.content : '';
  if (!userText) return res.status(400).json({ error: 'messages 不能为空' });

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  try {
    console.log('[qa/stream]', 'question=', String(userText).slice(0, 200));
    // 立即发送【思考过程】标记，让前端显示思考中
    writeSseChunk(res, '【思考过程】\n正在路由到知识库并检索相关内容…\n');

    // 路由：Hermes 5s 超时（KB 大概率失败，快速降级），失败降级为关键词分类
    const { category, rewrittenQuery } = await resolveRoute(userText, 5000);
    const kbName = await resolveKbName(category);
    console.log('[qa/stream]', 'route=', { category, kbName, rewrittenQuery: String(rewrittenQuery).slice(0, 200) });
    writeSseChunk(res, `已选择知识库：${kbName}\n检索关键词：${String(rewrittenQuery).slice(0, 120)}\n`);

    const kbResp = await kbChatWithFallback(rewrittenQuery, kbName, (msg) => writeSseChunk(res, msg));
    const sources = extractSources(kbResp);
    console.log('[qa/stream]', 'kb=', { kbName, sourcesCount: sources.length });

    // 从 search_docs 结果里提取文档片段（result 是嵌套数组 [[item,...]]，需 flat）
    const kbDocs = Array.isArray(kbResp?.result)
      ? kbResp.result.flat().map((r) => ({ text: r?.entity?.text ?? '', source: r?.entity?.source ?? '' })).filter(d => d.text.length > 10)
      : (kbResp?.source_documents ?? []).map((d, i) => ({ text: d.page_content ?? d.text ?? '', source: d?.metadata?.source ?? '' })).filter(d => d.text.length > 10);

    const docsContext = kbDocs.length
      ? kbDocs.map((d, i) => `[${i + 1}] ${d.text.slice(0, 600)}`).join('\n\n')
      : '（未检索到相关文档片段）';

    const finalSystem = `你是企业智能文档助手。严格按以下格式回复。

【思考过程】
1. 知识库：${kbName}，检索词：${rewrittenQuery}
2. 检索到 ${kbDocs.length} 条文档片段，来源：${sources.slice(0,3).join('、') || '无'}
3. 基于这些片段提取关键数据回答用户

【回答】
- 严格依据下方”检索文档片段”中出现的内容回答，不得编造数字或来源
- 引用具体片段时在句末加 [编号]，如 [1][2]
- 可用 Markdown 格式化

【参考来源】
${sources.length ? sources.map((s, i) => `- [${i + 1}] ${s}`).join('\n') : '- 暂无文档来源'}

检索文档片段：
${docsContext}

用户问题：${userText}`;

    const controller = new AbortController();
    const finalTimeout = setTimeout(() => controller.abort(), 45000);
    req.on('close', () => { clearTimeout(finalTimeout); controller.abort(); });

    let finalUpstream;
    try {
      finalUpstream = await fetch(HERMES_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${HERMES_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: HERMES_MODEL, messages: [{ role: 'system', content: finalSystem }, { role: 'user', content: userText }], stream: true }),
        signal: controller.signal,
      });
    } catch (fetchErr) {
      clearTimeout(finalTimeout);
      // Hermes 最终回答也超时/失败，把 KB 原始结果直接返回给用户
      const fallback = `【思考过程】\n已查询知识库 ${kbName}，检索词：${rewrittenQuery}，但智能引擎暂时无法响应。\n\n【回答】\n智能引擎连接超时，以下为知识库原始检索片段，请参考：\n\n${JSON.stringify(kbResp, null, 2).slice(0, 2000)}\n\n【参考来源】\n${sources.length ? sources.map((s, i) => `- [${i + 1}] ${s}`).join('\n') : '- 未返回来源信息'}`;
      writeSseChunk(res, fallback);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    clearTimeout(finalTimeout);
    if (!finalUpstream.ok) {
      const text = await finalUpstream.text();
      res.write(`data: ${JSON.stringify({ error: text })}\n\n`);
      res.end();
      return;
    }

    finalUpstream.body.on('data', (chunk) => {
      res.write(chunk);
    });
    finalUpstream.body.on('end', () => {
      res.end();
    });
    finalUpstream.body.on('error', (err) => {
      console.error('[qa/stream error]', err.message);
      res.end();
    });
  } catch (err) {
    console.error('[qa/stream]', err.message);
    res.write(`data: ${JSON.stringify({ error: err.message || '连接失败' })}\n\n`);
    res.end();
  }
});

// 流式调用（SSE）
app.post('/api/chat/stream', async (req, res) => {
  const { messages, system } = req.body;
  const fullMessages = system
    ? [{ role: 'system', content: system }, ...messages]
    : messages;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  try {
    const upstream = await fetch(HERMES_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${HERMES_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: HERMES_MODEL, messages: fullMessages, stream: true }),
    });

    if (!upstream.ok) {
      const text = await upstream.text();
      res.write(`data: ${JSON.stringify({ error: text })}\n\n`);
      res.end();
      return;
    }

    upstream.body.on('data', (chunk) => { res.write(chunk); });
    upstream.body.on('end', () => { res.write('data: [DONE]\n\n'); res.end(); });
    upstream.body.on('error', (err) => { console.error('[stream error]', err.message); res.end(); });
  } catch (err) {
    console.error('[chat/stream]', err.message);
    res.write(`data: ${JSON.stringify({ error: '连接失败' })}\n\n`);
    res.end();
  }
});

// 健康检查
app.get('/api/ping', (_req, res) => res.json({ ok: true }));

// SSE 管线测试端点 — 绕过 KB/Hermes，仅验证前端 SSE 消费是否正常
app.get('/api/ping/sse', (_req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const steps = ['测试步骤1：SSE 连接已建立', '测试步骤2：数据流式传输正常', '测试步骤3：即将结束'];
  let i = 0;
  const iv = setInterval(() => {
    if (i < steps.length) {
      writeSseChunk(res, steps[i] + '\n');
      i++;
    } else {
      clearInterval(iv);
      res.write('data: [DONE]\n\n');
      res.end();
    }
  }, 300);
});

app.listen(PORT, () => {
  console.log(`[代理服务] 运行在 http://localhost:${PORT}`);
  // 后台预热本地文件缓存，首次请求不再卡顿
  for (const kbName of Object.keys(LOCAL_KB_FILES)) {
    getLocalChunks(kbName).then(chunks =>
      console.log(`[prewarm] ${kbName} ${chunks.length} chunks ready`)
    ).catch(e => console.error('[prewarm]', kbName, e.message));
  }
});
