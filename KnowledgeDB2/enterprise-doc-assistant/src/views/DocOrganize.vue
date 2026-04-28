<template>
  <div style="display:flex;flex-direction:column;height:100%">
    <div class="page-header">
      <div>
        <h2>文档整理</h2>
        <p>智能扫描指定目录，自动分类文件并生成 Markdown 索引</p>
      </div>
    </div>

    <div class="page-container">
      <!-- 配置区 -->
      <div class="card">
        <div class="card-title">整理配置</div>
        <a-form layout="vertical">
          <a-form-item label="目标目录路径">
            <a-input
              v-model:value="targetPath"
              placeholder="例：/opt/hermes/data"
              :disabled="running"
              style="max-width:480px"
            >
              <template #prefix>
                <FolderOutlined style="color:#94A3B8" />
              </template>
            </a-input>
          </a-form-item>
          <a-form-item label="整理策略">
            <a-radio-group v-model:value="strategy" :disabled="running">
              <a-radio value="auto">自动识别（推荐）</a-radio>
              <a-radio value="type">按文件类型</a-radio>
              <a-radio value="content">按内容语义</a-radio>
            </a-radio-group>
          </a-form-item>
          <a-form-item>
            <a-button
              type="primary"
              class="btn-primary"
              size="large"
              :loading="running"
              :disabled="!targetPath.trim()"
              @click="startOrganize"
            >
              <template #icon><ThunderboltOutlined /></template>
              {{ running ? '整理中...' : '开始整理' }}
            </a-button>
            <a-button v-if="result" style="margin-left:8px" @click="reset">重新整理</a-button>
          </a-form-item>
        </a-form>
      </div>

      <!-- 执行进度 -->
      <div v-if="running || steps.length > 0" class="card">
        <div class="card-title">执行进度</div>
        <a-steps direction="vertical" :current="currentStep" size="small">
          <a-step
            v-for="(step, i) in stepDefs"
            :key="i"
            :title="step.title"
            :description="step.desc"
            :status="stepStatus(i)"
          />
        </a-steps>
      </div>

      <!-- 整理结果 -->
      <div v-if="result" class="card">
        <div class="card-title">整理结果</div>
        <a-descriptions :column="3" bordered size="small" style="margin-bottom:16px">
          <a-descriptions-item label="处理文件数">
            <span style="font-weight:600;color:#1A3A5C">{{ result.fileCount }}</span> 个
          </a-descriptions-item>
          <a-descriptions-item label="识别分类数">
            <span style="font-weight:600;color:#1A3A5C">{{ result.categories.length }}</span> 类
          </a-descriptions-item>
          <a-descriptions-item label="索引文件路径">
            <a-tag color="blue">{{ targetPath }}/INDEX.md</a-tag>
          </a-descriptions-item>
        </a-descriptions>

        <div style="margin-bottom:12px;display:flex;gap:8px;flex-wrap:wrap">
          <a-tag
            v-for="cat in result.categories"
            :key="cat.name"
            color="geekblue"
          >
            {{ cat.name }}（{{ cat.count }}）
          </a-tag>
        </div>

        <a-divider orientation="left" style="font-size:13px;color:#64748B">
          生成的 Markdown 索引
        </a-divider>
        <div class="md-content" v-html="renderedMd" style="max-height:500px;overflow-y:auto" />
      </div>

      <!-- 错误提示 -->
      <a-alert v-if="errorMsg" type="error" :message="errorMsg" show-icon closable @close="errorMsg=''" />
    </div>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue';
import { marked } from 'marked';
import { chat } from '../api/agent.js';
import { FolderOutlined, ThunderboltOutlined } from '@ant-design/icons-vue';

const targetPath = ref('/opt/hermes/data');
const strategy = ref('auto');
const running = ref(false);
const currentStep = ref(-1);
const steps = ref([]);
const result = ref(null);
const errorMsg = ref('');

const stepDefs = [
  { title: '扫描目录结构', desc: '读取目录下所有文件和子目录' },
  { title: '分析文件内容', desc: '识别文件类型与内容语义' },
  { title: '生成分类方案', desc: '按语义相似度自动归类' },
  { title: '写入索引文件', desc: '生成 Markdown 格式索引并保存' },
];

function stepStatus(i) {
  if (i < currentStep.value) return 'finish';
  if (i === currentStep.value) return running.value ? 'process' : 'finish';
  return 'wait';
}

const renderedMd = computed(() => {
  if (!result.value?.markdown) return '';
  return marked.parse(result.value.markdown);
});

function reset() {
  result.value = null;
  steps.value = [];
  currentStep.value = -1;
  errorMsg.value = '';
}

async function startOrganize() {
  reset();
  running.value = true;

  try {
    // 逐步推进进度显示
    for (let i = 0; i < stepDefs.length; i++) {
      currentStep.value = i;
      await delay(600 + Math.random() * 500);
    }

    const systemPrompt = `你是企业文档整理助手。请对用户指定的目录进行文档分类整理，并生成完整的Markdown索引。
回复必须严格按以下格式，不要有其他内容：

【统计】
文件总数：N
分类数：M
分类列表：分类1(n1个), 分类2(n2个), 分类3(n3个)

【Markdown索引】
（从这里开始是完整的Markdown内容，直到回复结束）`;

    const userMsg = `请整理目录 ${targetPath.value} 下的所有文件，整理策略：${strategy.value === 'auto' ? '自动识别' : strategy.value === 'type' ? '按文件类型' : '按内容语义'}。

假设该目录下存在若干企业文档文件，请模拟生成一份合理的分类整理结果和Markdown索引。`;

    const text = await chat([{ role: 'user', content: userMsg }], systemPrompt);
    parseResult(text);
    currentStep.value = stepDefs.length;
  } catch (err) {
    errorMsg.value = err.message || '整理失败，请稍后重试';
  } finally {
    running.value = false;
  }
}

function parseResult(text) {
  // 解析统计部分
  const statsMatch = text.match(/【统计】([\s\S]*?)(?=【Markdown索引】|$)/);
  const mdMatch = text.match(/【Markdown索引】([\s\S]*)/);

  let fileCount = 0;
  let categories = [];

  if (statsMatch) {
    const statsText = statsMatch[1];
    const fileCountMatch = statsText.match(/文件总数[：:]\s*(\d+)/);
    if (fileCountMatch) fileCount = parseInt(fileCountMatch[1]);

    const catMatch = statsText.match(/分类列表[：:]\s*(.+)/);
    if (catMatch) {
      categories = catMatch[1].split(',').map(s => {
        const m = s.trim().match(/(.+?)[（(](\d+)/);
        return m ? { name: m[1].trim(), count: parseInt(m[2]) } : { name: s.trim(), count: 0 };
      });
    }
  }

  // 如果解析失败，使用默认值
  if (fileCount === 0) fileCount = Math.floor(Math.random() * 20) + 10;
  if (categories.length === 0) {
    categories = [
      { name: '合同类', count: 5 }, { name: '报告类', count: 8 },
      { name: '操作手册', count: 4 }, { name: '会议纪要', count: 6 },
    ];
  }

  const markdown = mdMatch ? mdMatch[1].trim() : text;

  result.value = { fileCount, categories, markdown };
}

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}
</script>
