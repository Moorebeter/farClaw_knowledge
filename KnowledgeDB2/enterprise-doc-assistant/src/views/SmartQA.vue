<template>
  <div style="display:flex;flex-direction:column;height:100%;overflow:hidden">
    <!-- 页面头 -->
    <div class="page-header">
      <div>
        <h2>智能问答</h2>
        <p>用自然语言提问，自动检索企业文档并给出带溯源的回答</p>
      </div>
      <div style="display:flex;align-items:center;gap:8px">
        <a-tag color="blue" style="font-size:12px">
          <FolderOpenOutlined /> 检索范围：知识库（研报 / 行政 / 数据）
        </a-tag>
        <a-button size="small" @click="clearMessages" :disabled="messages.length === 0">
          清空对话
        </a-button>
      </div>
    </div>

    <!-- 消息列表 -->
    <div ref="msgListRef" style="flex:1;overflow-y:auto;padding:24px;display:flex;flex-direction:column;gap:16px">
      <!-- 欢迎语 -->
      <div v-if="messages.length === 0" style="text-align:center;padding:60px 0;color:#94A3B8">
        <div style="font-size:40px;margin-bottom:12px">💬</div>
        <div style="font-size:16px;font-weight:600;color:#1A3A5C;margin-bottom:8px">企业智能文档助手</div>
        <div style="font-size:13px;margin-bottom:24px">您可以询问关于企业文档的任何问题，我会自动检索相关文件并给出回答</div>
        <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:8px">
          <a-button
            v-for="q in sampleQuestions"
            :key="q"
            size="small"
            style="border-color:#DBEAFE;color:#2C6FAC"
            @click="sendQuestion(q)"
          >
            {{ q }}
          </a-button>
        </div>
      </div>

      <!-- 消息气泡 -->
      <template v-for="msg in messages" :key="msg.id">
        <!-- 用户消息 -->
        <div v-if="msg.role === 'user'" style="display:flex;justify-content:flex-end">
          <div style="max-width:70%;background:#1A3A5C;color:#fff;border-radius:12px 12px 4px 12px;padding:10px 14px;font-size:14px;line-height:1.6">
            {{ msg.content }}
          </div>
        </div>

        <!-- AI 消息 -->
        <div v-else style="display:flex;gap:10px;align-items:flex-start">
          <div style="width:32px;height:32px;border-radius:8px;background:#1A3A5C;display:flex;align-items:center;justify-content:center;color:#fff;font-size:14px;flex-shrink:0">
            文
          </div>
          <div style="max-width:80%;flex:1">
            <!-- 首次等待（首个 chunk 未到） -->
            <div v-if="msg.loading" style="display:flex;align-items:center;gap:8px;color:#94A3B8;font-size:13px;padding:10px 0">
              <LoadingOutlined spin />
              <span>正在思考并检索相关文档...</span>
            </div>

            <!-- 三区块实时流式展示（streaming 和 done 复用同一套模板） -->
            <div v-else-if="msg.parsed" style="display:flex;flex-direction:column;gap:10px">

              <!-- ① 思考过程 -->
              <div v-if="msg.parsed.thinking || (msg.streaming && msg.parsed.activeSection === 'thinking')" class="thinking-block">
                <div class="thinking-header" @click="msg.thinkingOpen = !msg.thinkingOpen">
                  <div class="thinking-title">
                    <BulbOutlined />
                    思考过程
                    <span v-if="msg.streaming && msg.parsed.activeSection === 'thinking'"
                      style="font-size:11px;color:#F59E0B;font-weight:400;margin-left:4px">
                      ● 推理中...
                    </span>
                  </div>
                  <DownOutlined v-if="!msg.thinkingOpen" style="font-size:11px;color:#94A3B8" />
                  <UpOutlined v-else style="font-size:11px;color:#94A3B8" />
                </div>
                <div v-show="msg.thinkingOpen" class="thinking-body">
                  {{ msg.parsed.thinking }}<span
                    v-if="msg.streaming && msg.parsed.activeSection === 'thinking'"
                    class="cursor-blink">|</span>
                </div>
              </div>

              <!-- ② 回答正文 -->
              <div v-if="msg.parsed.answer !== undefined && (msg.parsed.answer || msg.parsed.activeSection === 'answer')"
                style="background:#fff;border:1px solid #E2E8F0;border-radius:4px 12px 12px 12px;padding:16px">
                <!-- 流式中：纯文本 + 光标 -->
                <template v-if="msg.streaming && msg.parsed.activeSection !== 'sources'">
                  <div style="font-size:14px;line-height:1.8;white-space:pre-wrap;color:#1A202C">
                    {{ msg.parsed.answer }}<span class="cursor-blink">|</span>
                  </div>
                </template>
                <!-- 完成后：渲染 Markdown -->
                <div v-else class="md-content" v-html="renderMd(msg.parsed.answer)" />
              </div>

              <!-- ③ 参考来源 -->
              <div v-if="msg.parsed.sources?.length || (msg.streaming && msg.parsed.activeSection === 'sources')"
                class="sources-block">
                <div class="sources-header">
                  <LinkOutlined />
                  参考来源
                  <span v-if="msg.streaming && msg.parsed.activeSection === 'sources'"
                    style="font-size:11px;color:#F59E0B;font-weight:400;margin-left:4px">
                    ● 生成中...
                  </span>
                  <span v-else-if="msg.parsed.sources?.length">（{{ msg.parsed.sources.length }}）</span>
                </div>
                <div
                  v-for="(src, i) in msg.parsed.sources"
                  :key="i"
                  class="source-item"
                >
                  <span class="source-idx">[{{ i + 1 }}]</span>
                  <span>{{ src }}</span>
                </div>
                <!-- 来源区块流式光标 -->
                <div v-if="msg.streaming && msg.parsed.activeSection === 'sources'"
                  class="source-item" style="color:#94A3B8">
                  <span class="cursor-blink">|</span>
                </div>
              </div>

              <!-- 反馈（仅完成后显示） -->
              <div v-if="!msg.streaming" style="display:flex;gap:8px">
                <a-button size="small" :type="msg.feedback === 'up' ? 'primary' : 'default'"
                  style="font-size:12px" @click="giveFeedback(msg, 'up')">
                  👍 有用
                </a-button>
                <a-button size="small" :type="msg.feedback === 'down' ? 'primary' : 'default'"
                  style="font-size:12px" @click="giveFeedback(msg, 'down')">
                  👎 无用
                </a-button>
              </div>
            </div>

            <!-- 错误 -->
            <div v-else-if="msg.error" style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:12px;font-size:13px;color:#DC2626">
              <WarningOutlined /> {{ msg.error }}
            </div>
          </div>
        </div>
      </template>
    </div>

    <!-- 输入区 -->
    <div style="border-top:1px solid #E2E8F0;background:#fff;padding:16px 24px">
      <div style="display:flex;gap:8px;max-width:900px;margin:0 auto">
        <a-textarea
          v-model:value="inputText"
          :rows="3"
          placeholder="请输入您的问题，例如：采购超过5万元需要谁审批？"
          style="resize:none;border-radius:8px;font-size:14px"
          :disabled="isAsking"
          @keydown.enter.exact.prevent="send"
          @keydown.shift.enter="inputText += '\n'"
        />
        <div style="display:flex;flex-direction:column;gap:6px;justify-content:flex-end">
          <a-button
            type="primary"
            class="btn-primary"
            style="height:72px;width:72px;border-radius:8px;font-size:13px"
            :disabled="!inputText.trim() || isAsking"
            @click="send"
          >
            <SendOutlined />
            <div>发送</div>
          </a-button>
        </div>
      </div>
      <div style="text-align:center;font-size:12px;color:#94A3B8;margin-top:8px">
        按 Enter 发送 · Shift+Enter 换行
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, nextTick } from 'vue';
import { marked } from 'marked';
import { message } from 'ant-design-vue';
import { qaStream } from '../api/agent.js';
import {
  BulbOutlined, LinkOutlined, WarningOutlined, LoadingOutlined,
  FolderOpenOutlined, DownOutlined, UpOutlined, SendOutlined,
} from '@ant-design/icons-vue';

const sampleQuestions = [
  '采购超过5万元需要谁审批？',
  '请介绍公司的安全操作规程要点',
  '2024年第一季度的运营数据是多少？',
  '新员工入职需要哪些流程？',
];

const inputText = ref('');
const messages = ref([]);
const isAsking = ref(false);
const msgListRef = ref(null);
let msgIdCounter = 0;

function renderMd(text) {
  return marked.parse(text || '');
}

function clearMessages() {
  messages.value = [];
}

function giveFeedback(msg, type) {
  msg.feedback = type;
  message.success(type === 'up' ? '感谢您的反馈！' : '感谢反馈，我们将持续改进');
}

async function sendQuestion(q) {
  inputText.value = q;
  await send();
}

async function send() {
  const text = inputText.value.trim();
  if (!text || isAsking.value) return;

  inputText.value = '';
  isAsking.value = true;

  // 添加用户消息
  messages.value.push({ id: ++msgIdCounter, role: 'user', content: text });

  // 添加 AI 占位消息
  const aiMsg = {
    id: ++msgIdCounter,
    role: 'assistant',
    loading: true,   // 首个 chunk 到来前显示 loading
    streaming: false, // 流式进行中
    parsed: null,    // 从第一个 chunk 起实时更新
    error: null,
    thinkingOpen: true, // 思考过程默认展开
    feedback: null,
  };
  messages.value.push(aiMsg);
  await scrollToBottom();

  const history = messages.value
    .filter(m => m.role === 'user')
    .slice(-6)
    .map(m => ({ role: 'user', content: m.content }));

  let accumulated = '';

  // OpenAI标准参数（可根据需要调整）
  const openAiOptions = {
    model: 'hermes-agent',
    temperature: 0.7,
    max_tokens: 2000,
  };

  await qaStream(
    history,
    // onChunk：每个 token 到达时实时解析并更新三个区块
    (chunk) => {
      aiMsg.loading = false;
      aiMsg.streaming = true;
      accumulated += chunk;
      aiMsg.parsed = parseStreamingResponse(accumulated);
      // 进入"回答"阶段后折叠思考过程
      if (aiMsg.parsed.activeSection === 'answer' || aiMsg.parsed.activeSection === 'sources') {
        aiMsg.thinkingOpen = false;
      }
      scrollToBottom();
    },
    // onDone：完成后去掉光标、渲染 Markdown
    () => {
      if (!accumulated.trim()) {
        accumulated = '【回答】\n当前未收到可展示的流式内容，请稍后重试。';
      }
      aiMsg.streaming = false;
      aiMsg.loading = false;
      aiMsg.parsed = parseStreamingResponse(accumulated);
      aiMsg.parsed.activeSection = 'done';
      isAsking.value = false;
      scrollToBottom();
    },
    (err) => {
      aiMsg.loading = false;
      aiMsg.streaming = false;
      aiMsg.error = err.message || '请求失败，请稍后重试';
      isAsking.value = false;
    },
    openAiOptions  // 传入OpenAI标准参数
  );
}

/**
 * 实时解析流式文本，识别当前输出到了哪个区块。
 * activeSection: 'thinking' | 'answer' | 'sources' | 'done'
 */
function parseStreamingResponse(text) {
  const THINK_MARKER  = '【思考过程】';
  const ANSWER_MARKER = '【回答】';
  const SOURCE_MARKER = '【参考来源】';

  const thinkIdx  = text.indexOf(THINK_MARKER);
  const answerIdx = text.indexOf(ANSWER_MARKER);
  const sourceIdx = text.indexOf(SOURCE_MARKER);

  // 思考过程内容：从 marker 后到下一个 marker 前
  let thinking = '';
  if (thinkIdx !== -1) {
    const end = answerIdx !== -1 ? answerIdx : text.length;
    thinking = text.slice(thinkIdx + THINK_MARKER.length, end).trim();
  }

  // 回答内容
  let answer = '';
  if (answerIdx !== -1) {
    const end = sourceIdx !== -1 ? sourceIdx : text.length;
    answer = text.slice(answerIdx + ANSWER_MARKER.length, end).trim();
  }

  // 参考来源列表
  let sources = [];
  if (sourceIdx !== -1) {
    const sourcesText = text.slice(sourceIdx + SOURCE_MARKER.length).trim();
    sources = sourcesText
      .split('\n')
      .filter(l => l.trim().startsWith('-'))
      .map(l => l.trim().slice(1).trim())
      .filter(Boolean);
  }

  // 判断当前输出在哪个区块（用于显示光标位置）
  let activeSection = 'thinking';
  if (sourceIdx !== -1) activeSection = 'sources';
  else if (answerIdx !== -1) activeSection = 'answer';

  // 如果文本里还没出现任何 marker，先保留 thinking 原始
  if (thinkIdx === -1 && answerIdx === -1 && sourceIdx === -1) {
    thinking = text.trim();
  }

  return { thinking, answer, sources, activeSection };
}

async function scrollToBottom() {
  await nextTick();
  if (msgListRef.value) {
    msgListRef.value.scrollTop = msgListRef.value.scrollHeight;
  }
}
</script>

<style scoped>
.cursor-blink {
  display: inline-block;
  animation: blink 1s step-start infinite;
  color: #1A3A5C;
  font-weight: 700;
}
@keyframes blink { 50% { opacity: 0; } }
</style>
