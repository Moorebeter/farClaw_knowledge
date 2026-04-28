<template>
  <div class="layout-root">
    <!-- 顶部导航栏 -->
    <header class="layout-header">
      <div class="header-logo">文</div>
      <span class="header-title">企业智能文档助手</span>
      <div class="header-divider" />
      <span class="header-subtitle">知识管理平台 v1.0</span>
      <div class="header-spacer" />
      <div class="header-user">
        <UserOutlined />
        <span>管理员</span>
      </div>
    </header>

    <div class="layout-body">
      <!-- 左侧导航 -->
      <aside class="layout-sidebar">
        <div class="sidebar-section-label">核心功能</div>
        <router-link
          v-for="item in navItems"
          :key="item.path"
          :to="item.path"
          class="nav-item"
          :class="{ active: currentPath === item.path }"
        >
          <component :is="item.icon" class="nav-icon" />
          <span>{{ item.label }}</span>
        </router-link>

        <div class="sidebar-section-label" style="margin-top:auto">系统</div>
        <div class="nav-item" style="cursor:default;color:#94A3B8">
          <CheckCircleOutlined class="nav-icon" style="color:#10B981" />
          <span>引擎已连接</span>
        </div>
      </aside>

      <!-- 主内容区：keep-alive 保留各页面状态，切换标签不丢失上下文 -->
      <main class="layout-main">
        <router-view v-slot="{ Component }">
          <keep-alive>
            <component :is="Component" />
          </keep-alive>
        </router-view>
      </main>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import {
  UserOutlined,
  CheckCircleOutlined,
  UploadOutlined,
  FolderOpenOutlined,
  AppstoreOutlined,
  MessageOutlined,
} from '@ant-design/icons-vue';

const route = useRoute();
const currentPath = computed(() => route.path);

const navItems = [
  { path: '/upload', label: '文件上传', icon: UploadOutlined },
  { path: '/organize', label: '文档整理', icon: AppstoreOutlined },
  { path: '/browser', label: '目录浏览', icon: FolderOpenOutlined },
  { path: '/qa', label: '智能问答', icon: MessageOutlined },
];
</script>
