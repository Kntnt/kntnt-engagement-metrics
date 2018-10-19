import window from './window.js';
import $ from './dom-query.js';

export default class Viewport {

  constructor() {

    // Private JQuery object representing the viewport.
    this.$window = $(window);

  }

  // The viewport's height in pixels.
  get height() {
    return this.$window.height();
  }

  // Number of pixels from the document's top to the viewport's top.
  get top() {
    return this.$window.scrollTop();
  }

  // Number of pixels from the document's top to the viewport's
  // bottom, that is top + height.
  get bottom() {
    return this.top + this.height;
  }

}
