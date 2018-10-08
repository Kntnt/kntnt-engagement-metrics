/**
 * Kntnt's Engagement Metrics
 *
 * Version:     1.0.0.
 * Author:      Thomas Barregren
 * Author URI:  https://www.kntnt.com/
 */

var Kntnt = Kntnt || {};

Kntnt.EngagementMetrics = (() => {

    if (typeof document.visibilityState === 'undefined') {
        console.log("KntntEngagementMetrics reburies Page Visibility API.");
        return;
    }

    // TODO: Remove dependency on jQuery by creating a $ obeject that has necessary methods.
    if (typeof jQuery === 'undefined') {
        console.log("KntntEngagementMetrics can't run without jQuery.");
        return;
    }
    else {
        var $ = jQuery;
    }

    function assert(assertion, message = '') {
        if (!assertion) {
            throw new Error(message);
        }
    }

    class Viewport {

        constructor() {

            // Private JQuery object representing the viewport.
            this._$window = $(window);

        }

        // The viewport's height in pixels.
        get height() {
            return this._$window.height();
        }

        // Number of pixels from the document's top to the viewport's top.
        get top() {
            return this._$window.scrollTop();
        }

        // Number of pixels from the document's top to the viewport's
        // bottom, that is top + height.
        get bottom() {
            return this.top + this.height;
        }

    }

    class Timer {

        constructor(stopTime) {

            // The time when the timer should stop itself.
            this.stopTime = stopTime;

            // True if timer has reached its stop time, false otherwise.
            this.isFinished = false;

            // True if timer is paused, false otherwise.
            this.isPaused = false;

            // The timer is periodically updated. If the measured time reach
            // the stop time between two updates, this attribute will contain
            // the exceeding time. If another timer should have started a tick
            // at the same time as the this reached stop time, the former can
            // be adjusted by copying this attribute before its next tick.
            this.residual = 0;

            // Private.
            this.time = 0;

            // Private.
            this._targetRatio = 0;

            // Private.
            this._tickStartTime = null;

        }

        // Sets the ratio between the time of this timer and its max time
        // at which the current target is reached.
        set targetRatio(targetRatio) {
            this._targetRatio = targetRatio;
            if (this.isTargetReached) this.stop();
        }

        // Returns true if this timer has reached its current target as
        // expressed by the target ratio.
        get isTargetReached() {
            return this.time >= this._targetRatio * this.stopTime;
        }

        // Returns true if this timer will advanced when tick() is called.
        get isActive() {
            return !(this.isPaused || this.isTargetReached || this.isFinished);
        }

        // Returns true if this timer has a running tick.
        get isRunning() {
            return this._tickStartTime !== null;
        }

        pause() {
            this.isPaused = true;
            this.stop();
        }

        resume() {
            this.isPaused = false;
        }

        stop() {
            this._tickStartTime = null;
        }

        tick() {

            // Return if this timer doesn't run.
            if (!this.isActive) return;

            // Make a note of current time, to be used throughout the tick.
            const now = Date.now();

            // Make a note of the start time of the previous tick.
            const tickStartTime = this._tickStartTime;

            // Set the start time of the next tick.
            // The start time is residual time before now.
            this._tickStartTime = now - this.residual;

            // The setBackTime is now consumed and must therefore be reset.
            this.residual = 0;

            // Return if there were no previous tick.
            if (tickStartTime === null) return;

            // Update the timer.
            this.time += now - tickStartTime;

            // Stop timer if the target is reached.
            if (this.isTargetReached) {
                this.stop();
            }

            // If this timer has reached or exceed its stop time, it is
            // finished, so let's set its time to its stop time and store
            // the residual time.
            if (this.time >= this.stopTime) {
                this.isFinished = true;
                this.residual = this.time - Math.min(this.time, this.stopTime);
                this.time = this.stopTime;
            }

        }

    }

    class Element {

        constructor(element, readingSpeed, nextElement, viewport) {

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

            // The expected time in milliseconds to read this and following elements.
            this.contentTime = this.contentLength / this._readingSpeed;

            // The number of vertical pixels in this and following elements.
            // Notice that this calculation requires the element below
            // to be created first.
            this.contentDepth = this.height + (this._nextElement ? this._nextElement.contentDepth : 0);
        }

        // The estimated number of characters the visitor has read in this and
        // following elements.
        get readingLength() {
            return Math.round(this.readingTime * this._readingSpeed);
        }

        // The ratio between the time the visitor likely has spent on reading
        // content and the expected reading time for.
        get readingRatio() {
            return this.readingTime / this.contentTime;
        }

        get scanningRatio() {
            // TODO: HUR KAN scanningDepth > contentDepth
            assert(this.scanningDepth <= this.contentDepth, "scanningDepth = " + this.scanningDepth + ", contentDepth = " + this.contentDepth);
            return this.scanningDepth / this.contentDepth;
        }

        // The element's height in pixels.
        get height() {
            return this._$element.height();
        }

        // Number of pixels from the document's top to the element's top.
        get top() {
            return this._$element.offset().top;
        }

        // Number of pixels from the document's top to the element's
        // bottom, that is top + height.
        get bottom() {
            return this._$element.offset().top + this._$element.height();
        }

        // The amount of the element that is visible, expressed as an
        // ratio between the height of the visible area and the total
        // height.
        get visibility() {
            const above = Math.max(this._viewport.top - this.top, 0);
            const below = Math.max(this.bottom - this._viewport.bottom, 0);
            const outside = Math.min(above + below, this.height);
            return 1 - outside / this.height;
        }

        pause() {

            // If this element's timer is paused, then all following elements'
            // timers are paused as well, so let's return quickly.
            if (this._timer.isPaused) return;

            // Pause timer.
            this._timer.pause();

            // Pass on to next element.
            if (this._nextElement) this._nextElement.pause();

        }

        resume() {

            // If this element's timer is not paused, then all following
            // elements' timers are neither paused, so let's return quickly.
            if (!this._timer.isPaused) return;

            // Resume timer.
            this._timer.resume();

            // Pass on to next element.
            if (this._nextElement) this._nextElement.resume();

        }

        update() {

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

        visualizeState() {

            if (this._timer.isFinished) {

                // Green border around the element.
                this._$element.css('outline', '1px solid green');

                // Remove previous highlighting of text (if any).
                const $span = this._$element.find('.kntnt-ee-visualize-state');
                $span.replaceWith($span.contents());

                // Highlight the whole paragraph.
                this._$element.wrapInner('<span class="kntnt-ee-visualize-state" style="background-color: SpringGreen"></span>');

            }
            else if (this._timer.isPaused) {

                // Red border around the element.
                this._$element.css('outline', '1px solid red');

            }
            else if (this._timer.isRunning) {

                // Yellow border around the element.
                this._$element.css('outline', '1px solid gold');

                // Remove previous highlighting of text (if any).
                const $span = this._$element.find('.kntnt-ee-visualize-state');
                $span.replaceWith($span.contents());

                // Highlight the expected read text.
                const pos = Math.round(this._timer.time * this._readingSpeed);
                const html = this._$element.html();
                this._$element.html('<span class="kntnt-ee-visualize-state" style="background-color: yellow">' + html.slice(0, pos) + '</span>' + html.slice(pos));

            }
            else {

                // Blue border around the element.
                this._$element.css('outline', '1px solid blue');

            }

            if (this._nextElement) this._nextElement.visualizeState();

        }

        _updateReadingTime() {
            this.readingTime = this._timer.time + (this._nextElement ? this._nextElement.readingTime : 0);
        }

        _updateScanningDepth() {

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

    class AbstractListener {

        constructor() {

            assert(new.target !== AbstractListener, "AbstractListener is an abstract class.");

            this.settings = [];

            this.metrics = {
                'readingTime': 0,
                'contentTime': null,
                'readingLength': 0,
                'contentLength': null,
                'scanningDepth': 0,
                'contentDepth': null,
                'readingRatio': 0,
                'scanningRatio': 0
            };

        }

        run(settings) {
            this._settings = {...this._settings, ...settings};
        }

        update(metrics) {
            this.metrics = metrics;
        }

    }

    class Measurer {

        constructor() {

            // Default values for missing arguments in the settings array.
            this.settings = {

                // A string with comma separated JQuery selectors for
                // the elements to tracked.
                selectors: 'p',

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
                visualize: false

            };

            // Array of listeners. A listener is an object with following
            // interface: {
            //   settings: is set at the same time the listener is added
            //   run: () => { is called once after which update() might be called }
            //   update: (metrics) => { is regularly called with new values }
            //  }
            this.listners = [];

        }

        addListener(listener) {
            assert(listener instanceof AbstractListener, 'A listener must inherit AbstractListener');
            this.listners.push(listener);
        }

        run(settings = []) {

            // If a settings object is provided, it is stored without modifying
            // or deleting any property. Only default values for missing
            // settings are added. The stored settings object is passed to
            // every listener when added.
            this.settings = {...this.settings, ...settings};

            // Create timers for each element matching the provided selectors.
            const viewport = new Viewport;
            $(this.settings.selectors).get().reverse().forEach((element) => {
                this._elements = new Element(element, this.settings.readingSpeed, this._elements, viewport);
            });

            // Initially start/stop timers based on visibility.
            this.handleVisibilityChange();

            // Allow timers to run only when visible.
            document.addEventListener('visibilitychange', () => {
                this.handleVisibilityChange();
            }, false);

            // Allow timers only when there is no scroll.
            document.addEventListener('scroll', () => {
                this.handleScroll();
            }, false);

            // Periodically, tell elements to check if they are visible,
            // get data from elements and send it to listeners.
            setInterval(() => {
                this.beat();
            }, this.settings.beatInterval);

            // Tell listens to start.
            this.listners.forEach((listener) => {
                listener.run(this.settings);
            });

        }

        handleVisibilityChange() {
            if (document.visibilityState === 'visible') {
                this.resumeTimers();
            }
            else {
                this.pauseTimers();
            }
        }

        handleScroll() {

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

        beat() {

            // Tell all elements to update.
            this._elements.update();

            // If visualizing is enabled, tell all elements to visualize
            // their current state.
            if (this.settings.visualize) this._elements.visualizeState();

            // Get metrics about elements.
            const metrics = {

                // The estimated time in seconds a visitor has spent
                // on reading content.
                'readingTime': Math.round(this._elements.readingTime / 60),

                // The estimated time in seconds that a visitor need
                // to read the whole content.
                'contentTime': Math.round(this._elements.contentTime / 60),

                // The estimated number of characters a visitor has read.
                'readingLength': this._elements.readingLength,

                // The number of characters of the whole content.
                'contentLength': this._elements.contentLength,

                // The number of vertical pixels a visitors may be assumed
                // to have read or scanned.
                'scanningDepth': this._elements.scanningDepth,

                // The number of vertical pixels of the content.
                'contentDepth': this._elements.contentDepth,

                // The percentage of all content that the visitor can be
                // assumed to have read.
                'readingRatio': Math.round(this._elements.readingRatio * 100),

                // The percentage of all content that the visitor can be
                // assumed to have seen ("scanned").
                'scanningRatio': Math.round(this._elements.scanningRatio * 100)

            };

            // Call each listener and pass them the metrics.
            this.listners.forEach((listener) => {
                listener.update(metrics);
            });

        }

        pauseTimers() {
            this._elements.pause();
        }

        resumeTimers() {
            this._elements.resume();
        }

    }

    // Export the object `content` and the class `AbstractListener`.
    return {
        'measurer': new Measurer(),
        'AbstractListener': AbstractListener
    };

})();
