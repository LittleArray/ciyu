import { createRouter, createWebHashHistory } from 'vue-router';
import StudyView from '@/views/StudyView.vue';
import WrongView from '@/views/WrongView.vue';
import SearchView from '@/views/SearchView.vue';
import SettingsView from '@/views/SettingsView.vue';
import DiagnosisView from '@/views/DiagnosisView.vue';
import AboutView from '@/views/AboutView.vue';

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/words' },
    { path: '/words', name: 'words', component: StudyView },
    { path: '/wrong', name: 'wrong', component: WrongView },
    { path: '/search', name: 'search', component: SearchView },
    { path: '/settings', name: 'settings', component: SettingsView },
    { path: '/diagnosis', name: 'diagnosis', component: DiagnosisView },
    { path: '/about', name: 'about', component: AboutView },
    { path: '/:pathMatch(.*)*', redirect: '/words' }
  ],
  scrollBehavior() {
    return { top: 0 };
  }
});
