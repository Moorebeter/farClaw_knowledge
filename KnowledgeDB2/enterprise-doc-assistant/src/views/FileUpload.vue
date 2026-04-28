<template>
  <div style="display:flex;flex-direction:column;height:100%">
    <div class="page-header">
      <div>
        <h2>文件上传</h2>
        <p>将文件上传至企业文档库，支持 PDF、Word、Excel、TXT、Markdown 格式</p>
      </div>
    </div>

    <div class="page-container">
      <!-- 上传区域 -->
      <div class="card">
        <div class="card-title">选择上传文件</div>
        <div
          class="upload-dragger"
          :class="{ dragover: isDragging }"
          @dragover.prevent="isDragging = true"
          @dragleave="isDragging = false"
          @drop.prevent="handleDrop"
          @click="triggerInput"
        >
          <div class="upload-icon">
            <InboxOutlined />
          </div>
          <div style="font-size:15px;font-weight:600;color:#1A3A5C">
            点击或拖拽文件到此区域上传
          </div>
          <div class="upload-hint">支持批量上传，单个文件不超过 100MB</div>
          <div class="upload-hint" style="margin-top:4px">
            支持格式：PDF · Word · Excel · TXT · Markdown
          </div>
        </div>
        <input
          ref="fileInputRef"
          type="file"
          multiple
          style="display:none"
          accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.md"
          @change="handleFileSelect"
        />

        <div v-if="fileList.length > 0" style="margin-top:16px">
          <a-button
            type="primary"
            class="btn-primary"
            :loading="uploading"
            :disabled="uploading"
            @click="startUpload"
          >
            <template #icon><UploadOutlined /></template>
            开始上传（{{ fileList.length }} 个文件）
          </a-button>
          <a-button
            style="margin-left:8px"
            :disabled="uploading"
            @click="clearList"
          >
            清空列表
          </a-button>
        </div>
      </div>

      <!-- 文件列表 -->
      <div v-if="fileList.length > 0" class="card">
        <div class="card-title">上传列表</div>
        <div
          v-for="(file, idx) in fileList"
          :key="idx"
          style="margin-bottom:14px"
        >
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">
            <div style="display:flex;align-items:center;gap:8px">
              <span>{{ fileIcon(file.name) }}</span>
              <span style="font-size:13px;font-weight:500">{{ file.name }}</span>
              <span style="font-size:12px;color:#94A3B8">{{ formatSize(file.size) }}</span>
            </div>
            <span class="status-badge" :class="statusClass(file.status)">
              {{ statusLabel(file.status) }}
            </span>
          </div>
          <a-progress
            v-if="file.status !== 'pending'"
            :percent="file.progress"
            :status="file.status === 'done' ? 'success' : file.status === 'error' ? 'exception' : 'active'"
            size="small"
          />
        </div>
      </div>

      <!-- 上传完成统计 -->
      <div v-if="uploadDone" class="card" style="border-color:#10B981">
        <a-result
          status="success"
          :title="`上传完成，共上传 ${doneCount} 个文件`"
          :sub-title="`文件已存入企业文档库，路径：/opt/hermes/data`"
        >
          <template #extra>
            <a-button type="primary" class="btn-primary" @click="clearList">继续上传</a-button>
          </template>
        </a-result>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue';
import { message } from 'ant-design-vue';
import { InboxOutlined, UploadOutlined } from '@ant-design/icons-vue';

const fileInputRef = ref(null);
const isDragging = ref(false);
const uploading = ref(false);
const uploadDone = ref(false);
const fileList = ref([]);

const doneCount = computed(() => fileList.value.filter(f => f.status === 'done').length);

function triggerInput() {
  fileInputRef.value?.click();
}

function handleFileSelect(e) {
  addFiles(Array.from(e.target.files));
  e.target.value = '';
}

function handleDrop(e) {
  isDragging.value = false;
  addFiles(Array.from(e.dataTransfer.files));
}

function addFiles(files) {
  uploadDone.value = false;
  for (const f of files) {
    if (fileList.value.some(x => x.name === f.name)) continue;
    fileList.value.push({ name: f.name, size: f.size, status: 'pending', progress: 0 });
  }
}

async function startUpload() {
  if (!fileList.value.length) return;
  uploading.value = true;
  uploadDone.value = false;

  for (const file of fileList.value) {
    if (file.status === 'done') continue;
    file.status = 'uploading';
    file.progress = 0;

    // 模拟分段进度
    await simulateProgress(file);
  }

  uploading.value = false;
  uploadDone.value = true;
  message.success('所有文件上传完成');
}

function simulateProgress(file) {
  return new Promise(resolve => {
    const steps = [20, 45, 70, 90, 100];
    let i = 0;
    const interval = setInterval(() => {
      if (i >= steps.length) {
        clearInterval(interval);
        file.status = 'done';
        resolve();
        return;
      }
      file.progress = steps[i++];
    }, 300 + Math.random() * 400);
  });
}

function clearList() {
  fileList.value = [];
  uploadDone.value = false;
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function fileIcon(name) {
  const ext = name.split('.').pop().toLowerCase();
  const map = { pdf: '📄', doc: '📝', docx: '📝', xls: '📊', xlsx: '📊', txt: '📋', md: '📋' };
  return map[ext] || '📁';
}

function statusClass(s) {
  return { pending: 'info', uploading: 'warning', done: 'success', error: 'error' }[s] ?? 'info';
}

function statusLabel(s) {
  return { pending: '待上传', uploading: '上传中', done: '已完成', error: '失败' }[s] ?? s;
}
</script>
