import {
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  type PropType,
  type Ref,
  type ShallowRef,
} from "vue";
import {
  createMyEdit,
  type CursorPosition,
  type EmbedProvider,
  type IndentOptions,
  type LinkMetadataResolver,
  type MyEdit,
  type MyEditFeatures,
  type MyEditOptions,
  type MyEditTheme,
  type UrlResolver,
  type WikiLinkOptions,
} from "@myedit/core";

export interface UseMyEditOptions extends MyEditOptions {
  /** Initial Markdown used when value is undefined. */
  defaultValue?: string;
}

export function useMyEdit(
  containerRef: Ref<HTMLElement | null>,
  options: UseMyEditOptions = {},
): ShallowRef<MyEdit | null> {
  const editorRef = shallowRef<MyEdit | null>(null);

  onMounted(() => {
    const el = containerRef.value;
    if (!el) return;
    const { defaultValue, ...editorOptions } = options;
    editorRef.value = createMyEdit(el, { ...editorOptions, value: options.value ?? defaultValue });
  });

  onBeforeUnmount(() => {
    editorRef.value?.destroy();
    editorRef.value = null;
  });

  return editorRef;
}

export const MyEditEditor = defineComponent({
  name: "MyEditEditor",
  props: {
    modelValue: {
      type: String,
      default: undefined,
    },
    defaultValue: {
      type: String,
      default: undefined,
    },
    theme: {
      type: String as PropType<MyEditTheme>,
      default: "auto",
    },
    placeholder: {
      type: String,
      default: undefined,
    },
    readOnly: {
      type: Boolean,
      default: false,
    },
    indent: {
      type: Object as PropType<IndentOptions>,
      default: undefined,
    },
    features: {
      type: Object as PropType<MyEditFeatures>,
      default: undefined,
    },
    wikilink: {
      type: Object as PropType<WikiLinkOptions>,
      default: undefined,
    },
    embeds: {
      type: Array as PropType<EmbedProvider[]>,
      default: undefined,
    },
    resolveUrl: {
      type: Function as PropType<UrlResolver>,
      default: undefined,
    },
    resolveLinkMetadata: {
      type: Function as PropType<LinkMetadataResolver>,
      default: undefined,
    },
    extensions: {
      type: [Array, Object] as PropType<MyEditOptions["extensions"]>,
      default: undefined,
    },
  },
  emits: {
    "update:modelValue": (_value: string) => true,
    cursorChange: (_pos: CursorPosition) => true,
  },
  setup(props, { emit, expose }) {
    const containerRef = ref<HTMLElement | null>(null);
    const editorRef = shallowRef<MyEdit | null>(null);

    onMounted(() => {
      const el = containerRef.value;
      if (!el) return;
      editorRef.value = createMyEdit(el, {
        value: props.modelValue ?? props.defaultValue,
        theme: props.theme,
        placeholder: props.placeholder,
        readOnly: props.readOnly,
        indent: props.indent,
        features: props.features,
        wikilink: props.wikilink,
        embeds: props.embeds,
        resolveUrl: props.resolveUrl,
        resolveLinkMetadata: props.resolveLinkMetadata,
        extensions: props.extensions,
        onChange: (val) => emit("update:modelValue", val),
        onCursorChange: (pos) => emit("cursorChange", pos),
      });
    });

    onBeforeUnmount(() => {
      editorRef.value?.destroy();
      editorRef.value = null;
    });

    watch(
      () => props.modelValue,
      (val) => editorRef.value?.syncValue(val),
    );
    watch(
      () => props.theme,
      (t) => editorRef.value?.setTheme(t),
    );
    watch(
      () => props.readOnly,
      (ro) => editorRef.value?.setReadOnly(ro),
    );
    watch(
      () => props.indent,
      (indent) => {
        if (indent !== undefined) editorRef.value?.setIndent(indent);
      },
      { deep: true },
    );

    expose({ editor: editorRef });

    return () => h("div", { ref: containerRef });
  },
});
