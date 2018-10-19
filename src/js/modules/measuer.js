import window from "./window.js";
import $ from "./dom-query.js";
import { AbstractListener } from "./abstract-listener.js";
import { Viewport } from "./viewport.js";
import { Element } from "./element.js";

export class Measurer {

  constructor () {

    // Default values for missing arguments in the settings array.
    this.settings = {

      // A string with comma separated JQuery selectors for
      // the elements to tracked.
      selectors: "p",

      // Average number of characters read per minute.
      readingSpeed: 863,

      // The number of milliseconds before checking timers.
      beatInterval: 500,

      // Minimum pixels per second the content must move
      // vertical to be count as scroll.
      minScrollSpeed: 50,

      // The minimum length in milliseconds of the time span
      // over which the scrolling speed is calculated as
      // a moving average.
      movingAverageTime: 200,

      // Number of milliseconds to wait after last scrolling
      // event before timers start
      scrollReleaseTime: 500,

      // Control whether or not the process is visualized.
      // True turns on and false turns off.
      visualize: false,

    };

    // Array of listeners. A listener is an object with following
    // interface: {
    //   settings: is set at the same time the listener is added
    //   run: () => { is called once after which update() might be called }
    //   update: (metrics) => { is regularly called with new values }
    //  }
    this.listners = [];

  }

  addListener (listener) {
    if (!(listener instanceof AbstractListener)) {
      throw new Error("A listener must inherit AbstractListener");
    }
    this.listners.push(listener);
  }

  run (settings = []) {

    // If a settings object is provided, it is stored without modifying
    // or deleting any property. Only default values for missing
    // settings are added. The stored settings object is passed to
    // every listener when added.
    this.settings = Object.assign({}, this.settings, settings); // Cannot use this._settings = {...this._settings, ...settings} because Babel don't yet support literal object spreading introduced in ES2018.

    // Create timers for each element matching the provided selectors.
    const viewport = new Viewport;
    $(this.settings.selectors).get().reverse().forEach((element) => {
      this._elements = new Element(element, this.settings.readingSpeed, this._elements, viewport);
    });

    // Initially start/stop timers based on visibility.
    this.handleVisibilityChange();

    // Allow timers to run only when visible.
    document.addEventListener("visibilitychange", () => {
      this.handleVisibilityChange();
    }, false);

    // Allow timers only when there is no scroll.
    document.addEventListener("scroll", () => {
      this.handleScroll();
    }, false);

    // Periodically, tell elements to check if they are visible,
    // get data from elements and send it to listeners.
    this._intervalId = window.setInterval(() => this.beat(), this.settings.beatInterval);

    // Tell listens to start.
    this.listners.forEach((listener) => {
      listener.run(this.settings);
    });

  }

  handleVisibilityChange () {
    if (document.visibilityState === "visible") {
      this.resumeTimers();
    }
    else {
      this.pauseTimers();
    }
  }

  handleScroll () {

    // Prepare this event handler and make note of time and scroll
    // position if this is the very first scroll event captured.
    if (!this._scrollT) {
      this._$window = $(window);
      this._scrollY = this._$window.scrollTop();
      this._scrollT = Date.now();
      return;
    }

    // Do nothing if there hasn't past enough time since last
    // calculation. This is necessary to get the average scroll
    // speed rather than the momentarily ditto, and to not bog down
    // the browser with too much calculations.
    if (Date.now() - this._scrollT < this.settings.movingAverageTime) return;

    // Make a note of the old and new time
    const scrollT = this._scrollT;
    this._scrollT = Date.now();

    // Make a note of the old and new scroll position
    const scrollY = this._scrollY;
    this._scrollY = this._$window.scrollTop();

    // Calculate the scroll speed as pixels per seconds.
    const scrollSpeed = Math.abs(1000 * (this._scrollY - scrollY) / (this._scrollT - scrollT));

    // Very slow scroll doesn't count as scroll. This is necessary
    // to don't miss people reading while slowly scrolling, and to
    // not mistake involuntarily micro-movements.
    if (scrollSpeed < this.settings.minScrollSpeed) return;

    // Pause timers; arriving at this point indicates a scroll.
    this.pauseTimers();

    // Short stops in scrolling doesn't count as non-scroll.
    // This is necessary to allow finger movements, and to not
    // bog down the browser with too much calculations.
    clearTimeout(this.scrollReleaseTimer);
    this.scrollReleaseTimer = setTimeout(() => {
      this.resumeTimers();
    }, this.settings.scrollReleaseTime);

  }

  beat () {

    // Tell all elements to update.
    this._elements.update();

    // If visualizing is enabled, tell all elements to visualize
    // their current state.
    if (this.settings.visualize) this._elements.visualizeState();

    // Get metrics about elements.
    const metrics = {

      // The estimated time in seconds a visitor has spent
      // on reading content.
      "readingTime": Math.round(this._elements.readingTime / 60),

      // The estimated time in seconds that a visitor need
      // to read the whole content.
      "contentTime": Math.round(this._elements.contentTime / 60),

      // The estimated number of characters a visitor has read.
      "readingLength": this._elements.readingLength,

      // The number of characters of the whole content.
      "contentLength": this._elements.contentLength,

      // The number of vertical pixels a visitors may be assumed
      // to have read or scanned.
      "scanningDepth": this._elements.scanningDepth,

      // The number of vertical pixels of the content.
      "contentDepth": this._elements.contentDepth,

      // The percentage of all content that the visitor can be
      // assumed to have read.
      "readingRatio": Math.round(this._elements.readingRatio * 100),

      // The percentage of all content that the visitor can be
      // assumed to have seen ("scanned").
      "scanningRatio": Math.round(this._elements.scanningRatio * 100),

    };

    // Call each listener and pass them the metrics.
    this.listners.forEach((listener) => {
      listener.update(metrics);
    });

    // Return if not finished.
    if (this._elements.readingRatio < 1 && this._elements.scanningRatio < 1) return;

    // Stop beat; this script is done.
    window.clearInterval(this._intervalId);

  }

  pauseTimers () {
    this._elements.pause();
  }

  resumeTimers () {
    this._elements.resume();
  }

}
