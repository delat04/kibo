import { createApp } from 'vue'
import { createPinia } from 'pinia'
import VueApexCharts from 'vue3-apexcharts'
import '@fontsource/jetbrains-mono/300.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/gilda-display/400.css'   // report template serif (titles, KIBŌ wordmark)
import './styles/tokens.css'
import './styles/base.css'
import './styles/components.css'
import App from './App.vue'
import { router } from './router/index.js'
import { glide } from './lib/glide.js'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.use(VueApexCharts)
app.directive('glide', glide)
app.mount('#app')
