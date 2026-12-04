import { EditorView, WidgetType } from "@codemirror/view";

export class HrWidget extends WidgetType {
  constructor(private readonly pos: number) {
    super();
  }

  override eq(other: HrWidget): boolean {
    return this.pos === other.pos;
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "myedit-hr-wrapper";
    const hr = document.createElement("hr");
    hr.className = "myedit-hr";
    wrapper.appendChild(hr);

    wrapper.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({
        selection: { anchor: this.pos },
        scrollIntoView: true,
      });
      view.focus();
    });

    return wrapper;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}
