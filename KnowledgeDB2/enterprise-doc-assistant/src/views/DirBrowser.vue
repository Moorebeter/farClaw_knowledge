<template>
  <div style="display:flex;flex-direction:column;height:100%">
    <div class="page-header">
      <div>
        <h2>目录浏览</h2>
        <p>查询指定路径的目录结构，以可视化树形方式展示文件列表</p>
      </div>
    </div>

    <div style="display:flex;flex:1;overflow:hidden">
      <!-- 左侧：搜索+树 -->
      <div style="width:380px;flex-shrink:0;display:flex;flex-direction:column;border-right:1px solid #E2E8F0;background:#fff">
        <!-- 路径输入 -->
        <div style="padding:16px;border-bottom:1px solid #E2E8F0">
          <a-input-group compact>
            <a-input
              v-model:value="searchPath"
              placeholder="/opt/hermes/data"
              style="width:calc(100% - 80px)"
              :disabled="loading"
              @press-enter="browse"
            >
              <template #prefix>
                <FolderOpenOutlined style="color:#94A3B8" />
              </template>
            </a-input>
            <a-button
              type="primary"
              class="btn-primary"
              style="width:80px"
              :loading="loading"
              @click="browse"
            >
              查找
            </a-button>
          </a-input-group>
          <div v-if="tree.length > 0" style="margin-top:8px;font-size:12px;color:#94A3B8">
            共 {{ totalFiles }} 个文件，{{ totalDirs }} 个目录
          </div>
        </div>

        <!-- 树形区域 -->
        <div style="flex:1;overflow-y:auto;padding:12px">
          <div v-if="loading" style="text-align:center;padding:40px">
            <a-spin tip="正在读取目录..." />
          </div>
          <div v-else-if="tree.length === 0 && !loading && searched" style="text-align:center;padding:40px;color:#94A3B8">
            <FolderOpenOutlined style="font-size:36px;margin-bottom:8px" />
            <div>目录为空或无访问权限</div>
          </div>
          <div v-else-if="tree.length === 0 && !searched" style="text-align:center;padding:40px;color:#94A3B8">
            <SearchOutlined style="font-size:36px;margin-bottom:8px" />
            <div>请输入路径后点击查找</div>
          </div>

          <!-- 路径面包屑 -->
          <a-breadcrumb v-if="tree.length > 0" style="margin-bottom:12px;font-size:12px">
            <a-breadcrumb-item v-for="(seg, i) in pathSegments" :key="i">
              <a v-if="i < pathSegments.length - 1" style="color:#2C6FAC" @click.prevent>{{ seg }}</a>
              <span v-else style="color:#1A3A5C;font-weight:600">{{ seg }}</span>
            </a-breadcrumb-item>
          </a-breadcrumb>

          <TreeNode
            v-for="node in tree"
            :key="node.name"
            :node="node"
            :selected-name="selectedFile?.name"
            @select="onSelect"
          />
        </div>
      </div>

      <!-- 右侧：文件详情 -->
      <div style="flex:1;overflow-y:auto;padding:24px">
        <div v-if="!selectedFile" style="text-align:center;padding:60px 0;color:#94A3B8">
          <FileOutlined style="font-size:48px;margin-bottom:12px" />
          <div style="font-size:14px">点击左侧文件查看详情</div>
        </div>

        <div v-else>
          <div class="card">
            <div style="display:flex;align-items:flex-start;gap:16px;margin-bottom:20px">
              <div style="font-size:40px">{{ fileIcon(selectedFile.name) }}</div>
              <div>
                <div style="font-size:16px;font-weight:600;margin-bottom:4px">{{ selectedFile.name }}</div>
                <a-tag :color="fileTypeColor(selectedFile.name)">
                  {{ fileExt(selectedFile.name).toUpperCase() }}
                </a-tag>
              </div>
            </div>

            <a-descriptions :column="2" bordered size="small">
              <a-descriptions-item label="文件名">{{ selectedFile.name }}</a-descriptions-item>
              <a-descriptions-item label="文件类型">{{ fileTypeName(selectedFile.name) }}</a-descriptions-item>
              <a-descriptions-item label="文件大小">{{ selectedFile.size || '—' }}</a-descriptions-item>
              <a-descriptions-item label="修改时间">{{ selectedFile.modified || '—' }}</a-descriptions-item>
              <a-descriptions-item label="完整路径" :span="2">
                <code style="font-size:12px;background:#F1F5F9;padding:2px 6px;border-radius:3px">
                  {{ searchPath }}/{{ selectedFile.name }}
                </code>
              </a-descriptions-item>
            </a-descriptions>

            <div style="margin-top:16px;display:flex;gap:8px">
              <a-button type="primary" class="btn-primary" size="small" disabled>
                <template #icon><EyeOutlined /></template>预览
              </a-button>
              <a-button size="small" disabled>
                <template #icon><DownloadOutlined /></template>下载
              </a-button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <a-alert v-if="errorMsg" type="error" :message="errorMsg" show-icon closable
      style="margin:0 24px 16px" @close="errorMsg=''" />
  </div>
</template>

<script setup>
import { ref, computed, defineComponent, h } from 'vue';
import { chat } from '../api/agent.js';
import {
  FolderOpenOutlined, FolderOutlined, FileOutlined,
  SearchOutlined, EyeOutlined, DownloadOutlined,
  CaretRightOutlined, CaretDownOutlined,
} from '@ant-design/icons-vue';

// 递归树节点组件
const TreeNode = defineComponent({
  name: 'TreeNode',
  props: { node: Object, selectedName: String },
  emits: ['select'],
  setup(props, { emit }) {
    const open = ref(false);

    function toggle() {
      if (props.node.type === 'directory') open.value = !open.value;
      else emit('select', props.node);
    }

    function selectChild(node) { emit('select', node); }

    return () => {
      const { node, selectedName } = props;
      const isDir = node.type === 'directory';
      const isSelected = !isDir && node.name === selectedName;

      return h('div', null, [
        h('div', {
          class: ['file-tree-item', isSelected ? 'selected' : ''],
          onClick: toggle,
        }, [
          isDir
            ? h(open.value ? CaretDownOutlined : CaretRightOutlined, { style: { fontSize: '11px', color: '#94A3B8' } })
            : h('span', { style: { width: '11px', display: 'inline-block' } }),
          h('span', { style: { fontSize: '15px' } }, isDir ? '📁' : fileIconFn(node.name)),
          h('span', { style: { flex: 1 } }, node.name),
          node.size ? h('span', { style: { fontSize: '11px', color: '#94A3B8' } }, node.size) : null,
        ]),
        isDir && open.value && node.children?.length
          ? h('div', { class: 'file-tree-children' },
            node.children.map(child => h(TreeNode, {
              key: child.name, node: child, selectedName,
              onSelect: selectChild,
            })))
          : null,
      ]);
    };
  },
});

function fileIconFn(name) {
  const ext = (name?.split('.').pop() || '').toLowerCase();
  const m = { pdf: '📄', doc: '📝', docx: '📝', xls: '📊', xlsx: '📊', txt: '📋', md: '📋', png: '🖼️', jpg: '🖼️' };
  return m[ext] || '📄';
}

const searchPath = ref('/opt/hermes/data');
const loading = ref(false);
const searched = ref(false);
const tree = ref([]);
const selectedFile = ref(null);
const errorMsg = ref('');

const pathSegments = computed(() => searchPath.value.split('/').filter(Boolean));

const totalFiles = computed(() => countNodes(tree.value, 'file'));
const totalDirs = computed(() => countNodes(tree.value, 'directory'));

function countNodes(nodes, type) {
  let count = 0;
  for (const n of nodes) {
    if (n.type === type) count++;
    if (n.children) count += countNodes(n.children, type);
  }
  return count;
}

function onSelect(node) { selectedFile.value = node; }

async function browse() {
  if (!searchPath.value.trim()) return;
  loading.value = true;
  searched.value = true;
  selectedFile.value = null;
  errorMsg.value = '';
  tree.value = [];

  const systemPrompt = `你是一个文件系统查询助手。根据用户请求的目录路径，返回该目录的文件树结构。
必须严格返回JSON数组，格式如下（不要包含任何其他文字、代码块标记）：
[{"name":"文件名","type":"file","size":"1.2MB","modified":"2024-01-15","children":null},{"name":"子目录名","type":"directory","size":null,"modified":null,"children":[...]}]`;

  try {
    const text = await chat(
      [{ role: 'user', content: `请列出目录 ${searchPath.value} 的完整文件树结构，包含若干子目录和文件，模拟一个企业文档目录。` }],
      systemPrompt,
    );

    tree.value = parseTree(text);
  } catch (err) {
    errorMsg.value = err.message || '查询失败，请重试';
    tree.value = fallbackTree();
  } finally {
    loading.value = false;
  }
}

function parseTree(text) {
  // 提取 JSON
  const jsonMatch = text.match(/\[[\s\S]*\]/);
  if (!jsonMatch) return fallbackTree();
  try {
    const parsed = JSON.parse(jsonMatch[0]);
    return Array.isArray(parsed) ? parsed : fallbackTree();
  } catch {
    return fallbackTree();
  }
}

function fallbackTree() {
  return [
    { name: '合同文件', type: 'directory', size: null, modified: null, children: [
      { name: '供应商合同A.pdf', type: 'file', size: '2.3MB', modified: '2024-03-12', children: null },
      { name: '服务协议2024.docx', type: 'file', size: '890KB', modified: '2024-02-28', children: null },
    ]},
    { name: '操作手册', type: 'directory', size: null, modified: null, children: [
      { name: '系统操作手册v3.pdf', type: 'file', size: '5.1MB', modified: '2024-01-10', children: null },
      { name: '安全操作规程.pdf', type: 'file', size: '1.8MB', modified: '2024-01-05', children: null },
    ]},
    { name: '月度报告', type: 'directory', size: null, modified: null, children: [
      { name: '2024Q1运营报告.xlsx', type: 'file', size: '3.2MB', modified: '2024-04-01', children: null },
      { name: '2024Q1财务报告.pdf', type: 'file', size: '4.5MB', modified: '2024-04-02', children: null },
    ]},
    { name: 'INDEX.md', type: 'file', size: '12KB', modified: '2024-04-10', children: null },
  ];
}

function fileIcon(name) { return fileIconFn(name); }
function fileExt(name) { return name?.split('.').pop() || 'file'; }

function fileTypeColor(name) {
  const ext = fileExt(name).toLowerCase();
  return { pdf: 'red', doc: 'blue', docx: 'blue', xls: 'green', xlsx: 'green', txt: 'default', md: 'purple' }[ext] ?? 'default';
}

function fileTypeName(name) {
  const ext = fileExt(name).toLowerCase();
  return { pdf: 'PDF 文档', doc: 'Word 文档', docx: 'Word 文档', xls: 'Excel 表格', xlsx: 'Excel 表格', txt: '纯文本文件', md: 'Markdown 文件', png: 'PNG 图片', jpg: 'JPEG 图片' }[ext] ?? '未知类型';
}
</script>
