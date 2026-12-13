// Helpers of the in-place "Meilleurs posts" editor (ReportPosts.vue).
import { reactive } from 'vue'

/** dataTransfer type of a post being dragged (lowercase: some browsers lowercase types). */
export const POST_DT = 'application/x-kibo-post'

/** Drag state shared by every posts slide, so a post can be dropped on another slide. */
export const dnd = reactive({ id: null, photo: null })

/** dataTransfer type of a post photo being moved to another post (swap). */
export const PHOTO_DT = 'application/x-kibo-photo'
export const isPhotoDrag = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes(PHOTO_DT)
export const isPostDrag = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes(POST_DT)
export const isFileDrag = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files')

/** Image file → JPEG data URL, longest side ≤ `max` px (white background for transparent PNGs). */
export function imgData(file, max = 960, q = 0.8) {
  return new Promise((res, rej) => {
    if (!file || !/^image\//.test(file.type || '')) { rej(new Error('not an image')); return }
    const fr = new FileReader()
    fr.onload = () => {
      const im = new Image()
      im.onload = () => {
        const s = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas')
        c.width = Math.max(1, Math.round(im.width * s)); c.height = Math.max(1, Math.round(im.height * s))
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height)
        res(c.toDataURL('image/jpeg', q))
      }
      im.onerror = rej; im.src = fr.result
    }
    fr.onerror = rej; fr.readAsDataURL(file)
  })
}

/** Quick prompts of the "Suggestions IA" menu. */
export const POST_PROMPT = 'Rédige une analyse courte de ce post et explique pourquoi il a bien performé.'
export const POST_SUGGESTIONS = [
  ['Rédiger l’analyse', 'Rédige une analyse courte de ce post et explique pourquoi il a bien performé, en t’appuyant sur ses métriques. Mets-la dans le texte du post.'],
  ['Raccourcir le texte', 'Raccourcis le texte de ce post pour qu’il tienne en deux lignes sur la slide, sans perdre l’idée principale.'],
  ['Ajouter le contexte de la campagne', 'Ajoute au texte de ce post le contexte de la campagne dont il fait partie (objectif, période, cible), en une phrase.'],
]
