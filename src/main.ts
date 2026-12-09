import { createApp } from 'vue'
import App from './App.vue'
import { installDesktopFolderPicker } from './desktop/folderHandles'
import './styles.css'

// 桌面版：用 Electron 的文件夹对话框补齐 showDirectoryPicker，浏览器里不会生效。
installDesktopFolderPicker()

createApp(App).mount('#app')
