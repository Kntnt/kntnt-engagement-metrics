/**
 * Kntnt's Engagement Metrics Listener for Google Analytics
 *
 * Version:     1.0.0.
 * Author:      Thomas Barregren
 * Author URI:  https://www.kntnt.com/
 */

(() => {

    // Make sure Kntnt.EngagementMetrics.measurer exists to continue.
    if (typeof Kntnt === 'undefined' || typeof Kntnt.EngagementMetrics === 'undefined' || typeof Kntnt.EngagementMetrics.measurer === 'undefined') return;

    class GoogleAnalyticsListener extends Kntnt.EngagementMetrics.AbstractListener {

        constructor() {

            super();

            // Default values for missing arguments in the settings array.
            this.settings = {

                // The name of the GA category.
                gaCategory: 'Articles',

                // The maximum number of reading events. Set to 0 to disable.
                // For each n in 1, 2, …, gaNumberReadingTimeEvents, an event
                // will be sent about the time when the reading ration reaches
                // n x p, where p is 100 / gaNumberReadingTimeEvents rounded
                // to nearest integer. The event's action are named "Read p%".
                // Thus, if gaNumberReadingTimeEvents is 10 (default),
                // the actions will be named "Read 10%", "Read 20%", …,
                // "Read 100%". The label is named as the article's title. The
                // value is the number of seconds estimated spent on reading.
                gaNumberReadingTimeEvents: 10,

                // The maximum number of scanning events. Set to 0 to disable.
                // For each n in 1, 2, …, gaNumberScanningDepthEvents, an event
                // will be sent about the time when the scanning ration reaches
                // n x p, where p is 100 / gaNumberScanningDepthEvents rounded
                // to nearest integer. The event's action are named
                // "Scanned p%". Thus, if gaNumberReadingTimeEvents is
                // 4 (default), the actions will be named "Scanned 25%",
                // "Scanned 50%", …, "Scanned 100%". The label is named as
                // the article's title. The value is the number of seconds
                // estimated characters read.
                gaNumberScanningDepthEvents: 4,

                // When a reading time event is sent to GA, the customer
                // dimension with this slot number (e.g. dimension1 if
                // gaReadingTimeDimensionSlot == 1) is assigned the action's
                // name (see above). Set gaReadingTimeDimensionSlot to 0 to
                // disable (default).
                gaReadingTimeDimensionSlot: 0,

                // When a scanning depth event is sent to GA, the customer
                // dimension with this slot number (e.g. dimension2 if
                // gaReadingTimeDimensionSlot == 2) is assigned the action's
                // name (see above). Set gaScanningDepthDimensionSlot to 0 to
                // disable (default).
                gaScanningDepthDimensionSlot: 0,

                // When an event is sent to GA, the customer metric with this
                // slot number (e.g. metric1 if gaReadingTimeMetricSlot == 1)
                // is assigned the current reading time in seconds.
                // Set gaReadingTimeMetricSlot to 0 to disable (default).
                gaReadingTimeMetricSlot: 0,

                // When an event is sent to GA, the customer metric with this
                // slot number (e.g. metric2 if gaReadingLengthMetricSlot == 2)
                // is assigned he current reading length in characters.
                // Set gaReadingLengthMetricSlot to 0 to disable (default).
                gaReadingLengthMetricSlot: 0,

                // When an event is sent to GA, the customer metric with this
                // slot number (e.g. metric3 if gaScanningDepthMetricSlot == 3)
                // is assigned he current scanning depth in pixels.
                // Set gaScanningDepthMetricSlot to 0 to disable (default).
                gaScanningDepthMetricSlot: 0,

                // When an event is sent to GA, the customer metric with this
                // slot number (e.g. metric4 if gaReadingRatioMetricSlot == 4)
                // is assigned he current reading ratio in percentage.
                // Set gaReadingRatioMetricSlot to 0 to disable (default).
                gaReadingRatioMetricSlot: 0,

                // When an event is sent to GA, the customer metric with this
                // slot number (e.g. metric5 if gaScanningRatioMetricSlot == 5)
                // is assigned he current reading time in percentage.
                // Set gaScanningRatioMetricSlot to 0 to disable (default).
                gaScanningRatioMetricSlot: 0,

                // Minimum percentage read for non-bounce. That is, events
                // sent up til but not including this reading ratio (in percent)
                // are non-interactive, and thereafter interactive.
                gaBounceLimit: 20,

            };

            this.send = this._api();

        }

        get gaDimensions() {
            return this._join('dimension', {
                'gaReadingTimeDimensionSlot': 'readingTime',
                'gaScanningDepthDimensionSlot': 'scanningDepth'
            });
        }

        get gaMetrics() {
            return this._join('metric', {
                'gaReadingTimeMetricSlot': 'readingTime',
                'gaReadingLengthMetricSlot': 'readingLength',
                'gaScanningDepthMetricSlot': 'scanningDepth',
                'gaReadingRatioMetricSlot': 'readingRatio',
                'gaScanningRatioMetricSlot': 'scanningRatio'
            });
        }

        _join(prefix, obj) {
            return Object.assign(...Object.entries(obj).map(([settingName, metricName]) => {
                const slot = this.settings[settingName];
                return slot > 0 ? {[prefix + slot]: this.metrics[metricName]} : {};
            }));
        }

        // Start listening.
        run(settings) {

            // Update settings.
            this.settings = {...this.settings, ...settings};

            // Target to be reached before sending reading event.
            if (this.settings.gaNumberReadingTimeEvents > 0) {
                this._readingRatioTarget = 100 / this.settings.gaNumberReadingTimeEvents;
            }
            else {
                this._readingRatioTarget = 101; // Will never be reached.
            }

            // Target to be reached before sending scanning event.
            if (this.settings.gaNumberScanningDepthEvents > 0) {
                this._scanningRatioTarget = 100 / this.settings.gaNumberScanningDepthEvents;
            }
            else {
                this._scanningRatioTarget = 101; // Will never be reached.
            }

            // The title of his article.
            this._title = document.getElementsByTagName("title")[0].innerHTML;

            // Start periodically reporting to Google Analytics.
            setInterval(() => this.report(), this.settings.beatInterval);

        }

        // TODO: WHY IS THE SCANNING VALUE CONTINUING TO INCREASE AFTER 100%???
        report() {
            this._reportReadingTime();
            this._reportScanningTime();
        }

        _reportReadingTime() {

            // Do nothing if the reading ration has not been reached.
            if (this.metrics.readingRatio < this._readingRatioTarget) return;

            // Increment target; previous target has been reached.
            this._readingRatioTarget += 100 / this.settings.gaNumberReadingTimeEvents;

            // Send to Google Analytics.
            this._send("Read " + Math.round(this._readingRatioTarget) + "%", this.metrics.readingTime);

        }

        _reportScanningTime() {

            // Do nothing if the scanning ration has not been reached.
            if (this.metrics.scanningRatio < this._scanningRatioTarget) return;

            // Since the scanning ratio might "jump" due to fast scroll, we
            // might need to increase the target more han just one increment.
            do {

                // Increment target; previous target has been reached.
                this._scanningRatioTarget += 100 / this.settings.gaNumberScanningDepthEvents;

            }
            while (this.metrics.scanningRatio >= this._scanningRatioTarget);

            // Send to Google Analytics.
            this._send("Scanned " + Math.round(this._scanningRatioTarget) + "%", this.metrics.scanningDepth);

        }

        _send(action, value) {
            this.send(action, this._title, value, {...this.gaDimensions, ...this.gaMetrics}, this.metrics.readingRatio < this.settings.gaBounceLimit);
        }

        _api() {
            if (typeof gtag === 'function') {
                return this._sendGTag;
            }
            else if (typeof ga === 'function') {
                return this._sendGA;
            }
            else if (typeof window['dataLayer'] !== "undefined" && typeof window['dataLayer'].push === "function") {
                return this._sendDataLayer;
            }
            else {
                return this._sendConsole;
            }
        }

        // Google Tag Manager tracking
        // TODO: NEEDS WORK
        _sendDataLayer(action, label, value, fields, nonInteraction) {
            window['dataLayer'].push({
                'event': this.settings.gaAction,
                'gaCategory': this.settings.gaCategory,
                'gaAction': this.settings.gaAction,
                'label': label,
                'value': value,
                'eventNonInteraction': nonInteraction
            });
        }

        // Global site tag tracking
        // TODO: NEEDS WORK
        _sendGTag(action, label, value, fields, nonInteraction) {
            gtag('event', action, {
                'event_category': this.settings.gaCategory,
                'event_label': label,
                'value': value,
                'non_interaction': nonInteraction
            });
        }

        // Google Analytics Universal tracking
        _sendGA(action, label, value, fields, nonInteraction) {
            fields.nonInteraction = nonInteraction;
            ga('send', 'event', this.settings.gaCategory, action, label, value, fields);
        }

        // Default when no tracking code is found.
        _sendConsole(action, label, value, fields, nonInteraction) {
            console.log("Google Analytics tracking code missing.\n" + JSON.stringify({
                'command': 'event',
                'gaCategory': this.settings.gaCategory,
                'gaAction': action,
                'label': label,
                'value': value,
                'fields': fields,
                'nonInteraction': nonInteraction
            }, null, 2));
        }

    }

    // Add a GoogleAnalyticsListener to the measurer.
    if (Kntnt != null && Kntnt.EngagementMetrics != null) {
        Kntnt.EngagementMetrics.measurer.addListener(new GoogleAnalyticsListener());
    }

})();

