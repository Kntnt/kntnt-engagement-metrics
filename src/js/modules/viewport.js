import window from "./window.js";
import $ from "./dom-query.js";

export class Viewport {

  constructor () {

    // Private JQuery object representing the viewport.
    this._$window = $(window);

  }

  // The viewport's height in pixels.
  get height () {
    return this._$window.height();
  }

  // Number of pixels from the document's top to the viewport's top.
  get top () {
    return this._$window.scrollTop();
  }

  // Number of pixels from the document's top to the viewport's
  // bottom, that is top + height.
  get bottom () {
    return this.top + this.height;
  }

}
