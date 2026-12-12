import { createMyEdit, type MyEdit, type MyEditOptions } from "@myedit/core";
import type { ActionReturn } from "svelte/action";

export interface MyEditActionOptions extends MyEditOptions {
  /** Called once the MyEdit instance is created */
  onReady?: (editor: MyEdit) => void;
}

/**
 * Svelte action: `<div use:myedit={{ value, theme, onChange }} />`
 */
export function myedit(
  node: HTMLElement,
  initialOptions: MyEditActionOptions = {},
): ActionReturn<MyEditActionOptions> {
  let currentOptions = initialOptions;

  const editor = createMyEdit(node, {
    value: initialOptions.value,
    theme: initialOptions.theme,
    placeholder: initialOptions.placeholder,
    readOnly: initialOptions.readOnly,
    indent: initialOptions.indent,
    features: initialOptions.features,
    wikilink: initialOptions.wikilink,
    embeds: initialOptions.embeds,
    resolveUrl: initialOptions.resolveUrl,
    resolveLinkMetadata: initialOptions.resolveLinkMetadata,
    extensions: initialOptions.extensions,
    onChange: (val) => currentOptions.onChange?.(val),
    onCursorChange: (pos) => currentOptions.onCursorChange?.(pos),
  });

  initialOptions.onReady?.(editor);

  return {
    update(nextOptions: MyEditActionOptions = {}) {
      currentOptions = nextOptions;
      if (nextOptions.value !== undefined) {
        editor.setValue(nextOptions.value);
      }
      if (nextOptions.theme !== undefined) {
        editor.setTheme(nextOptions.theme);
      }
      if (nextOptions.readOnly !== undefined) {
        editor.setReadOnly(nextOptions.readOnly);
      }
      if (nextOptions.indent !== undefined) {
        editor.setIndent(nextOptions.indent);
      }
    },
    destroy() {
      editor.destroy();
    },
  };
}
