<script setup lang="ts">
import { useTheme } from 'vuetify'
import {
  createJSONEditor,
  isJSONContent,
  Mode,
  type Content,
  type JsonEditor,
} from 'vanilla-jsoneditor'
import 'vanilla-jsoneditor/themes/jse-theme-dark.css'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    modelValue: string
    readOnly?: boolean
    /** Accessible name for the editor surface */
    ariaLabel?: string
  }>(),
  {
    readOnly: false,
    ariaLabel: 'JSON',
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const rootEl = ref<HTMLDivElement | null>(null)
const theme = useTheme()
const isDark = computed(() => theme.global.current.value.dark === true)

let editor: JsonEditor | null = null
/** 程序化 set/update 期间忽略 onChange，避免回写抖动 */
let suppressChange = false

function contentFromText(text: string): Content {
  const raw = text ?? ''
  const trimmed = raw.trim()
  // 空串保持 text 模式空内容，避免界面显示 {} 而 model 仍是 ''
  if (!trimmed) return { text: '' }
  try {
    return { json: JSON.parse(trimmed) as unknown }
  } catch {
    return { text: raw }
  }
}

function modeForContent(content: Content): Mode {
  return isJSONContent(content) ? Mode.tree : Mode.text
}

function textFromContent(content: Content): string {
  if (isJSONContent(content)) {
    return JSON.stringify(content.json, null, 2)
  }
  return typeof content.text === 'string' ? content.text : ''
}

/** 字面相等，或双方均可 parse 且 canonical JSON 相同 */
function sameDocumentText(a: string, b: string): boolean {
  if (a === b) return true
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b))
  } catch {
    return false
  }
}

function mountEditor(): void {
  const target = rootEl.value
  if (!target || editor) return
  const content = contentFromText(props.modelValue)
  editor = createJSONEditor({
    target,
    props: {
      content,
      mode: modeForContent(content),
      readOnly: props.readOnly,
      ariaLabel: props.ariaLabel,
      onChange: (updated: Content) => {
        if (suppressChange) return
        emit('update:modelValue', textFromContent(updated))
      },
    },
  })
}

onMounted(() => {
  mountEditor()
})

onBeforeUnmount(() => {
  const current = editor
  editor = null
  void current?.destroy()
})

watch(
  () => props.modelValue,
  (next) => {
    if (!editor) return
    if (sameDocumentText(textFromContent(editor.get()), next)) return
    const content = contentFromText(next)
    suppressChange = true
    editor.set(content)
    editor.updateProps({ mode: modeForContent(content) })
    void nextTick(() => {
      suppressChange = false
    })
  },
)

watch(
  () => props.readOnly,
  (readOnly) => {
    editor?.updateProps({ readOnly })
  },
)

watch(
  () => props.ariaLabel,
  (ariaLabel) => {
    editor?.updateProps({ ariaLabel })
  },
)
</script>

<template>
  <div
    ref="rootEl"
    class="vanilla-json-editor"
    :class="{ 'jse-theme-dark': isDark }"
    :style="{ colorScheme: isDark ? 'dark' : 'light' }"
  />
</template>

<style scoped>
.vanilla-json-editor {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.vanilla-json-editor :deep(.jse-main) {
  box-sizing: border-box;
  height: 100%;
  max-height: 100%;
  border-radius: 4px;
  overflow: hidden;
}

/* tree/text 内容区自带滚动；保证在定高弹窗内可见滚动条 */
.vanilla-json-editor :deep(.jse-contents),
.vanilla-json-editor :deep(.cm-editor),
.vanilla-json-editor :deep(.cm-scroller) {
  min-height: 0;
}
</style>
