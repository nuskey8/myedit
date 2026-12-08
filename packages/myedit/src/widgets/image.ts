import { EditorView, WidgetType } from "@codemirror/view";
import { createCodeToggleButton, shouldIgnoreWidgetEvent } from "../extensions/source-toggle.ts";

export class ImageWidget extends WidgetType {
  constructor(
    private readonly src: string,
    private readonly alt: string,
    private readonly pos: number,
    private readonly lineNumber: number,
    private readonly block = false,
  ) {
    super();
  }

  override eq(other: ImageWidget): boolean {
    return (
      this.src === other.src &&
      this.alt === other.alt &&
      this.pos === other.pos &&
      this.lineNumber === other.lineNumber &&
      this.block === other.block
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement(this.block ? "div" : "span");
    wrapper.className = this.block
      ? "myedit-image-wrapper myedit-image-block myedit-hover-block"
      : "myedit-image-wrapper myedit-hover-block";
    wrapper.setAttribute("data-myedit-widget", "image");

    const img = document.createElement("img");
    img.src = this.src;
    img.alt = this.alt;
    img.className = "myedit-image";
    img.loading = "lazy";

    wrapper.appendChild(img);
    wrapper.appendChild(createCodeToggleButton(view, this.lineNumber, this.pos));

    return wrapper;
  }

  override ignoreEvent(event: Event): boolean {
    return shouldIgnoreWidgetEvent(event);
  }
}
