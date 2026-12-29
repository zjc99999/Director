import { createRouter, createWebHistory } from 'vue-router';

const routes = [
  { path: '/', name: 'home', component: () => import('../views/Home.vue') },
  {
    path: '/projects/:id', name: 'project', component: () => import('../views/ProjectLayout.vue'),
    children: [
      { path: '', redirect: 'topic' },
      { path: 'topic', name: 'topic', component: () => import('../views/Topic.vue') },
      { path: 'outline', name: 'outline', component: () => import('../views/Outline.vue') },
      { path: 'script', name: 'script', component: () => import('../views/Script.vue') },
      { path: 'assets', name: 'assets', component: () => import('../views/Assets.vue') },
      { path: 'board', name: 'board', component: () => import('../views/Board.vue') },
      { path: 'pack', name: 'pack', component: () => import('../views/Pack.vue') },
      { path: 'cut', name: 'cut', component: () => import('../views/Cut.vue') },
      { path: 'chats', name: 'chats', component: () => import('../views/Stages.vue') },
      { path: 'tasks', name: 'tasks', component: () => import('../views/Tasks.vue') },
      { path: 'settings', name: 'project-settings', component: () => import('../views/ProjectSettings.vue') },
    ],
  },
  { path: '/settings', name: 'settings', component: () => import('../views/Settings.vue') },
];

export default createRouter({ history: createWebHistory(), routes });
