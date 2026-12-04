import { EditorView, WidgetType } from "@codemirror/view";

export class CheckboxWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly from: number,
    private readonly to: number,
  ) {
    super();
  }

  override eq(other: CheckboxWidget): boolean {
    return this.checked === other.checked && this.from === other.from && this.to === other.to;
  }

  override toDOM(view: EditorView): HTMLElement {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = this.checked;
    input.className = "myedit-task-checkbox";
    input.setAttribute("aria-label", this.checked ? "Completed task" : "Incomplete task");

    input.addEventListener("mousedown", (e) => {
      e.preventDefault();
      if (view.state.readOnly) return;
      const nextText = this.checked ? "[ ]" : "[x]";
      view.dispatch({
        changes: { from: this.from, to: this.to, insert: nextText },
      });
    });

    input.addEventListener("click", (e) => {
      if (view.state.readOnly) {
        e.preventDefault();
      }
    });

    return input;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}
