import { defineStore } from 'pinia'
import { ref } from 'vue'

let n = 0
export const useToasts = defineStore('toasts', () => {
  const items = ref([])
  function push({ tone = 'info', title, body = '', action = null, timeout = 4200 }) {
    const id = ++n
    items.value.push({ id, tone, title, body, action })
    if (timeout) setTimeout(() => dismiss(id), timeout)
    return id
  }
  const dismiss = (id) => { items.value = items.value.filter((t) => t.id !== id) }
  return { items, push, dismiss }
})
