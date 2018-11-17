import $ from './dom-query.js';
import Timer from './timer.js';

export default class Element {

  constructor(element, readingSpeed, nextElement, viewport) {

    this.$element = $(element);

    this.nextElement = nextElement;

    this.viewport = viewport;

    this.readingSpeed = readingSpeed / 60 / 1000; // characters per millisecond

    this.timer = new Timer(this.$element.text().length / this.readingSpeed);

    // The number of characters in this element.
    this.length = this.$element.text().length;

    // The expected time in milliseconds to read this element.
    this.expectedReadingTime = this.$element.text().length / this.readingSpeed;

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
    this.contentLength = this.length + (this.nextElement ? this.nextElement.contentLength : 0);

    // The expected time in milliseconds to read this and following
    // elements.
    this.contentTime = this.contentLength / this.readingSpeed;

    // The length in pixels of the content. Notice that this calculation
    // requires the element below to be created first.
    this.contentDepth = this.nextElement ? this.nextElement.contentDepth : this.bottom;
  }

  // The estimated number of characters the visitor has read in this and
  // following elements.
  get readingLength() {
    return Math.round(this.readingTime * this.readingSpeed);
  }

  // The ratio between the time the visitor likely has spent on reading
  // content and the expected reading time for.
  get readingRatio() {
    return this.readingTime / this.contentTime;
  }

  get scanningRatio() {
    return this.scanningDepth / this.contentDepth;
  }

  // The element's height in pixels.
  get height() {
    return this.$element.height();
  }

  // Number of pixels from the document's top to the element's top.
  get top() {
    return this.$element.offset().top;
  }

  // Number of pixels from the document's top to the element's
  // bottom, that is top + height.
  get bottom() {
    return this.$element.offset().top + this.$element.height();
  }

  // The amount of the element that is visible, expressed as an
  // ratio between the height of the visible area and the total
  // height.
  get visibility() {
    const above = Math.max(this.viewport.top - this.top, 0);
    const below = Math.max(this.bottom - this.viewport.bottom, 0);
    const outside = Math.min(above + below, this.height);
    return 1 - outside / this.height;
  }

  pause() {

    // If this element's timer is paused, then all following elements'
    // timers are paused as well, so let's return quickly.
    if (this.timer.isPaused) return;

    // Pause timer.
    this.timer.pause();

    // Pass on to next element.
    if (this.nextElement) this.nextElement.pause();

  }

  resume() {

    // If this element's timer is not paused, then all following
    // elements' timers are neither paused, so let's return quickly.
    if (!this.timer.isPaused) return;

    // Resume timer.
    this.timer.resume();

    // Pass on to next element.
    if (this.nextElement) this.nextElement.resume();

  }

  update() {

    // If this element's timer is paused, then all element's timers
    // are paused, so we can quickly return.
    if (this.timer.isPaused) return;

    // The target ratio of this element's timer (i.e. the ratio between
    // the measured reading time and the expected reading time) is
    // equal to this element's visibility (i.e. the ratio between the
    // visible height and the element's height.)
    this.timer.targetRatio = this.visibility;

    // Advance this elements timer.
    this.timer.tick();

    // Only pass the baton to the next element if this element
    // currently has no more content that can be read.
    if (!this.timer.isActive && this.nextElement) {
      this.nextElement.timer.residual = this.timer.residual;
      this.nextElement.update();
    }

    // Update metrics that are inferred through recursion.
    // At this point the recursion has taken place.
    this.updateReadingTime();
    this.updateScanningDepth();

  }

  visualizeState() {

    if (this.timer.isFinished) {

      // Green border around the element.
      this.$element.css('outline', '1px solid green');

      // Remove previous highlighting of text (if any).
      const $span = this.$element.find('.konzilo-ee-visualize-state');
      $span.replaceWith($span.contents());

      // Highlight the whole paragraph.
      this.$element.wrapInner('<span class="konzilo-ee-visualize-state" style="background-color: SpringGreen"></span>');

    }
    else if (this.timer.isPaused) {

      // Red border around the element.
      this.$element.css('outline', '1px solid red');

    }
    else if (this.timer.isRunning) {

      // Yellow border around the element.
      this.$element.css('outline', '1px solid gold');

      // Remove previous highlighting of text (if any).
      const $span = this.$element.find('.konzilo-ee-visualize-state');
      $span.replaceWith($span.contents());

      // Highlight the expected read text.
      const pos = Math.round(this.timer.time * this.readingSpeed);
      const html = this.$element.html();
      this.$element.html(`<span class="konzilo-ee-visualize-state" style="background-color: yellow">${html.slice(0, pos)}</span>${html.slice(pos)}`);

    }
    else {

      // Blue border around the element.
      this.$element.css('outline', '1px solid blue');

    }

    if (this.nextElement) this.nextElement.visualizeState();

  }

  updateReadingTime() {
    this.readingTime = this.timer.time + (this.nextElement ? this.nextElement.readingTime : 0);
  }

  updateScanningDepth() {

    // The reading depth is the reading depth set by the element below,
    // if it is greater than zero.
    if (this.nextElement && this.nextElement.scanningDepth > 0) {
      this.scanningDepth = this.nextElement.scanningDepth;
      return;
    }

    // At this point, we know that no element further down has
    // been read. Let's see how many vertical pixels the reading
    // of this element corresponds to.
    const pixels = Math.round(this.height * this.timer.time / this.expectedReadingTime);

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
