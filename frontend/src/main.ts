import { createApp } from 'vue';
import { createPinia } from 'pinia';
import '@/styles/tokens.css';
import '@/styles/app.css';
import App from './App.vue';
import { router } from './router';
import { useAppStore } from './stores/app';
import { useOverlayStore } from './stores/overlay';
import { installNativeHooks } from './platform/host';

const pinia = createPinia();
const vueApp = createApp(App);
vueApp.use(pinia);
vueApp.use(router);

const overlay = useOverlayStore(pinia);
const appStore = useAppStore(pinia);

// 挂载前先注册原生桥接钩子，确保 Android MainActivity.readyPoll 首帧即可捕获
installNativeHooks(() => overlay.closeTop());

vueApp.mount('#app');
void appStore.boot();
