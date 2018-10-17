import $ from "./dom-query.js";
import { Timer } from "./timer.js";

export class Element {

  constructor (element, readingSpeed, nextElement, viewport) {

    this._$element = $(element);

    this._nextElement = nextElement;

    this._viewport = viewport;

    this._readingSpeed = readingSpeed / 60 / 1000; // characters per millisecond

    this._timer = new Timer(this._$element.text().length / this._readingSpeed);

    // The number of characters in this element.
    this.length = this._$element.text().length;

    // The expected time in milliseconds to read this element.
    this.expectedReadingTime = this._$element.text().length / this._readingSpeed;

    // The estimated time in milliseconds the visitor has spent on
    // reading this and following elements.
    this.readingTime = 0;

    // The ratio between the distances from top of this content to the
    // estimated last read character and from top to bottom of this
    // content.
    this.scanningDepth = 0;

    // The number of characters in this and following elements.
    // Notice that this calculation requires the element below
    // to be created first.
    this.contentLength = this.length + (this._nextElement ? this._nextElement.contentLength : 0);

    // The expected time in milliseconds to read this and following
    // elements.
    this.contentTime = this.contentLength / this._readingSpeed;

    // The length in pixels of the content. Notice that this calculation
    // requires the element below to be created first.
    this.contentDepth = this._nextElement ? this._nextElement.contentDepth : this.bottom;
  }

  // The estimated number of characters the visitor has read in this and
  // following elements.
  get readingLength () {
    return Math.round(this.readingTime * this._readingSpeed);
  }

  // The ratio between the time the visitor likely has spent on reading
  // content and the expected reading time for.
  get readingRatio () {
    return this.readingTime / this.contentTime;
  }

  get scanningRatio () {
    return this.scanningDepth / this.contentDepth;
  }

  // The element's height in pixels.
  get height () {
    return this._$element.height();
  }

  // Number of pixels from the document's top to the element's top.
  get top () {
    return this._$element.offset().top;
  }

  // Number of pixels from the document's top to the element's
  // bottom, that is top + height.
  get bottom () {
    return this._$element.offset().top + this._$element.height();
  }

  // The amount of the element that is visible, expressed as an
  // ratio between the height of the visible area and the total
  // height.
  get visibility () {
    const above = Math.max(this._viewport.top - this.top, 0);
    const below = Math.max(this.bottom - this._viewport.bottom, 0);
    const outside = Math.min(above + below, this.height);
    return 1 - outside / this.height;
  }

  pause () {

    // If this element's timer is paused, then all following elements'
    // timers are paused as well, so let's return quickly.
    if (this._timer.isPaused) return;

    // Pause timer.
    this._timer.pause();

    // Pass on to next element.
    if (this._nextElement) this._nextElement.pause();

  }

  resume () {

    // If this element's timer is not paused, then all following
    // elements' timers are neither paused, so let's return quickly.
    if (!this._timer.isPaused) return;

    // Resume timer.
    this._timer.resume();

    // Pass on to next element.
    if (this._nextElement) this._nextElement.resume();

  }

  update () {

    // If this element's timer is paused, then all element's timers
    // are paused, so we can quickly return.
    if (this._timer.isPaused) return;

    // The target ratio of this element's timer (i.e. the ratio between
    // the measured reading time and the expected reading time) is
    // equal to this element's visibility (i.e. the ratio between the
    // visible height and the element's height.)
    this._timer.targetRatio = this.visibility;

    // Advance this elements timer.
    this._timer.tick();

    // Only pass the baton to the next element if this element
    // currently has no more content that can be read.
    if (!this._timer.isActive && this._nextElement) {
      this._nextElement._timer.residual = this._timer.residual;
      this._nextElement.update();
    }

    // Update metrics that are inferred through recursion.
    // At this point the recursion has taken place.
    this._updateReadingTime();
    this._updateScanningDepth();

  }

  visualizeState () {

    if (this._timer.isFinished) {

      // Green border around the element.
      this._$element.css("outline", "1px solid green");

      // Remove previous highlighting of text (if any).
      const $span = this._$element.find(".kntnt-ee-visualize-state");
      $span.replaceWith($span.contents());

      // Highlight the whole paragraph.
      this._$element.wrapInner("<span class=\"kntnt-ee-visualize-state\" style=\"background-color: SpringGreen\"></span>");

    }
    else if (this._timer.isPaused) {

      // Red border around the element.
      this._$element.css("outline", "1px solid red");

    }
    else if (this._timer.isRunning) {

      // Yellow border around the element.
      this._$element.css("outline", "1px solid gold");

      // Remove previous highlighting of text (if any).
      const $span = this._$element.find(".kntnt-ee-visualize-state");
      $span.replaceWith($span.contents());

      // Highlight the expected read text.
      const pos = Math.round(this._timer.time * this._readingSpeed);
      const html = this._$element.html();
      this._$element.html("<span class=\"kntnt-ee-visualize-state\" style=\"background-color: yellow\">" + html.slice(0, pos) + "</span>" + html.slice(pos));

    }
    else {

      // Blue border around the element.
      this._$element.css("outline", "1px solid blue");

    }

    if (this._nextElement) this._nextElement.visualizeState();

  }

  _updateReadingTime () {
    this.readingTime = this._timer.time + (this._nextElement ? this._nextElement.readingTime : 0);
  }

  _updateScanningDepth () {

    // The reading depth is the reading depth set by the element below,
    // if it is greater than zero.
    if (this._nextElement && this._nextElement.scanningDepth > 0) {
      this.scanningDepth = this._nextElement.scanningDepth;
      return;
    }

    // At this point, we know that no element further down has
    // been read. Let's see how many vertical pixels the reading
    // of this element corresponds to.
    const pixels = Math.round(this.height * this._timer.time / this.expectedReadingTime);

    // Reading corresponding at most a half vertical pixel
    // is not considered as a read.
    if (pixels > 0) {

      // This element is the on furthest down that has been read.
      // Reading depth is the estimated number of pixels from
      // the top of the document that the visitor must have scrolled
      // (not necessary read) to see the last read character.
      this.scanningDepth = this.top + pixels;

    }

  }

}
