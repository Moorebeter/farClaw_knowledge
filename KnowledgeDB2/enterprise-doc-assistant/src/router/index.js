import { createRouter, createWebHistory } from 'vue-router';
import FileUpload from '../views/FileUpload.vue';
import DocOrganize from '../views/DocOrganize.vue';
import DirBrowser from '../views/DirBrowser.vue';
import SmartQA from '../views/SmartQA.vue';

const routes = [
  { path: '/', redirect: '/qa' },
  { path: '/upload', component: FileUpload, meta: { title: '文件上传' } },
  { path: '/organize', component: DocOrganize, meta: { title: '文档整理' } },
  { path: '/browser', component: DirBrowser, meta: { title: '目录浏览' } },
  { path: '/qa', component: SmartQA, meta: { title: '智能问答' } },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

export default router;
