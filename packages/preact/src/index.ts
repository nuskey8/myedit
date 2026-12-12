import { h, type JSX, type RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { createMyEdit, type MyEdit, type MyEditOptions } from "@myedit/core";

export interface UseMyEditOptions extends MyEditOptions {
  /** Initial Markdown used when value is undefined. */
  defaultValue?: string;
}

export interface MyEditProps extends UseMyEditOptions {
  class?: string;
  style?: JSX.CSSProperties;
  editorRef?: RefObject<MyEdit | null>;
}

export function useMyEdit(
  containerRef: RefObject<HTMLElement | null>,
  options: UseMyEditOptions = {},
): RefObject<MyEdit | null> {
  const instanceRef = useRef<MyEdit | null>(null);
  const mountedRef = useRef(false);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const initial = optionsRef.current;
    const editor = createMyEdit(el, {
      value: initial.value ?? initial.defaultValue,
      theme: initial.theme,
      placeholder: initial.placeholder,
      readOnly: initial.readOnly,
      indent: initial.indent,
      features: initial.features,
      wikilink: initial.wikilink,
      embeds: initial.embeds,
      resolveUrl: initial.resolveUrl,
      resolveLinkMetadata: initial.resolveLinkMetadata,
      extensions: initial.extensions,
      onChange: (val) => optionsRef.current.onChange?.(val),
      onCursorChange: (pos) => optionsRef.current.onCursorChange?.(pos),
    });
    instanceRef.current = editor;
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      editor.destroy();
      instanceRef.current = null;
    };
  }, [containerRef]);

  useEffect(() => {
    if (mountedRef.current) {
      instanceRef.current?.syncValue(options.value);
    }
  }, [options.value]);

  useEffect(() => {
    if (mountedRef.current && options.theme !== undefined) {
      instanceRef.current?.setTheme(options.theme);
    }
  }, [options.theme]);

  useEffect(() => {
    if (mountedRef.current && options.readOnly !== undefined) {
      instanceRef.current?.setReadOnly(options.readOnly);
    }
  }, [options.readOnly]);

  useEffect(() => {
    if (mountedRef.current && options.indent !== undefined) {
      instanceRef.current?.setIndent(options.indent);
    }
  }, [options.indent?.type, options.indent?.size]);

  return instanceRef;
}

export function MyEditEditor(props: MyEditProps) {
  const { class: className, style, editorRef, ...options } = props;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useMyEdit(containerRef, options);

  useEffect(() => {
    if (!editorRef) return;
    editorRef.current = instanceRef.current;
    return () => {
      editorRef.current = null;
    };
  }, [editorRef, instanceRef]);

  return h("div", { ref: containerRef, class: className, style });
}
