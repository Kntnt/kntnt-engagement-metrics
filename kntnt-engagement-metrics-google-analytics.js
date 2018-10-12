/**
 * Kntnt's Engagement Metrics Listener for Google Analytics
 *
 * Version:     1.0.0.
 * Author:      Thomas Barregren
 * Author URI:  https://www.kntnt.com/
 */

(() => {

    // Make sure Kntnt.EngagementMetrics.measurer exists.
    if (typeof Kntnt === "undefined" || typeof Kntnt.EngagementMetrics === "undefined" || typeof Kntnt.EngagementMetrics.measurer === "undefined") return;

    class GoogleAnalyticsListener extends Kntnt.EngagementMetrics.AbstractListener {

        constructor() {

            super();

            // Default values for missing arguments in the settings array.
            this.settings = {

                // An array of percentages. When the reading ratio has reached
                // or exceeded a percentage, a reading time event is sent.
                // An empty array disables scanning depth events.
                gaReadingTimeEvents: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],

                // An array of percentages. When the scanning ratio has reached
                // or exceeded a percentage, a reading time event is sent.
                // An empty array disables scanning depth events.
                gaScanningDepthEvents: [25, 50, 75, 100],

                // The Google Analytics category name used by both
                // the reading time events and the scanning depth events.
                gaCategory: "Articles",

                // The  Google Analytics action name used by the reading time
                // event. The placeholder {0} is replaced with the highest
                // percentage in gaReadingTimeEvents less than or equal
                // to the current reading ratio.
                gaReadingTimeEventName: "Reading {0}%",

                // The  Google Analytics action name used by the scanning depth
                // event. The placeholder {0} is replaced with the highest
                // percentage in gaScanningDepthEvents less than or equal
                // to the current scanning ratio.
                gaScanningDepthEventName: "Scanning {0}%",

                // When a reading time event is sent to GA, the customer
                // dimension with this name (e.g. dimension1) is assigned
                // the event's name (see above). Leave empty to disable.
                gaReadingTimeDimensionSlot: "",

                // When a scrolling depth event is sent to GA, the customer
                // dimension with this name (e.g. dimension2) is assigned
                // the event's name (see above). Leave empty to disable.
                gaScanningDepthDimensionSlot: "",

                // When an event is sent to GA, the customer metric with this
                // name (e.g. metric1) is assigned the current reading time in
                // seconds. Leave empty to disable.
                gaReadingTimeMetricSlot: "",

                // When an event is sent to GA, the customer metric with this
                // name (e.g. metric2) is assigned the current reading length
                // in characters. Leave empty to disable.
                gaReadingLengthMetricSlot: "",

                // When an event is sent to GA, the customer metric with this
                // name (e.g. metric3) is assigned the current scanning depth
                // in pixels. Leave empty to disable.
                gaScanningDepthMetricSlot: "",

                // When an event is sent to GA, the customer metric with this
                // name (e.g. metric4) is assigned the current reading ratio in
                // percentage. Leave empty to disable.
                gaReadingRatioMetricSlot: "",

                // When an event is sent to GA, the customer metric with this
                // name (e.g. metric5) is assigned the current reading time in
                // percentage. Leave empty to disable.
                gaScanningRatioMetricSlot: "",

                // Minimum percentage read for non-bounce. That is, events
                // sent up til but not including this reading ratio (in
                // percent) are non-interactive, and thereafter interactive.
                gaBounceLimit: 10,

            };

            // The function send(action, label, value, fields, nonInteraction)
            // sends Google Analytics an event with the provided action, label
            // and value. Category is set to settings.gaCategory. Fields should
            // be a possible empty object with key/value pairs also sent to
            // Google Analytics. The event is interactive if and only if
            // nonInteraction == false.
            this.send = this._api();

            // Counts the number of reading time events that have or should
            // have been sent.
            this.readingTimeEventCounter = 0;

            // Counts the number of scanning depth events that have or should
            // have been sent.
            this.scanningDepthEventCounter = 0;

            // Declaration of the action names of the reading time events.
            // Is set in run().
            this.gaReadingTimeEventNames = {};

            // Declaration of the action names of the scanning depth events.
            // Is set in run().
            this.gaScanningDepthEventNames = {};

        }

        // A possible empty key/value-object where keys are Google Analytics'
        // slot names for custom dimensions and values are their corresponding
        // current values.
        get gaDimensions() {
            return this._gaCustomData({
                "gaReadingTimeDimensionSlot": "readingTime",
                "gaScanningDepthDimensionSlot": "scanningDepth",
            });
        }

        // A possible empty key/value-object where keys are Google Analytics'
        // slot names for custom metrics and values are their corresponding
        // current values.
        get gaMetrics() {
            return this._gaCustomData({
                "gaReadingTimeMetricSlot": "readingTime",
                "gaReadingLengthMetricSlot": "readingLength",
                "gaScanningDepthMetricSlot": "scanningDepth",
                "gaReadingRatioMetricSlot": "readingRatio",
                "gaScanningRatioMetricSlot": "scanningRatio",
            });
        }

        // Start listening.
        run(settings) {

            // Update settings.
            this.settings = {...this.settings, ...settings};

            // Generate reading time event's names.
            this.gaReadingTimeEventNames = this.settings.gaReadingTimeEvents.map((percentage) => {
                return this._format(this.settings.gaReadingTimeEventName, percentage);
            });

            // Generate scanning depth event's names.
            this.gaScanningDepthEventNames = this.settings.gaScanningDepthEvents.map((percentage) => {
                return this._format(this.settings.gaScanningDepthEventName, percentage);
            });

            // The title of his article.
            this._title = document.getElementsByTagName("title")[0].innerHTML;

            // Start periodically reporting to Google Analytics.
            this._intervalId = setInterval(() => this.report(), this.settings.beatInterval);

        }

        // Report to Google Analytics.
        report() {

            // Report reading time.
            while (this.metrics.readingRatio >= this.settings.gaReadingTimeEvents[this.readingTimeEventCounter]) {
                this._send(this.gaReadingTimeEventNames[this.readingTimeEventCounter++], this.metrics.readingTime);
            }

            // Report scanning depth.
            while (this.metrics.scanningRatio >= this.settings.gaScanningDepthEvents[this.scanningDepthEventCounter]) {
                this._send(this.gaScanningDepthEventNames[this.scanningDepthEventCounter++], this.metrics.scanningDepth);
            }

            // Return if not finished.
            if (this.metrics.readingRatio < 100 || this.metrics.scanningRatio < 100) return;

            // Stop periodically reporting to Google Analytics;
            // this script is done.
            clearInterval(this._intervalId);

        }

        // Given an object of key/values of property names in the settings
        // object (keys) and property names in the metrics object (values),
        // and a prefix to the slot numbers hold by the settings properties
        // (i.e. 'dimension' and 'metrics'), this function returns
        // a key/value-object where keys are Google Analytics' slot names for
        // custom dimensions or metrics and values are their corresponding
        // current values.
        _gaCustomData(relations) {
            return Object.assign(...Object.entries(relations).map(([slotName, metricName]) => {
                return this.settings[slotName] ? {[this.settings[slotName]]: this.metrics[metricName]} : {};
            }));
        }

        // Returns string after substituting {0}, {1}, {2}, … with corresponding
        // string from ...substitutions.
        _format(string, ...substitutions) {
            substitutions.forEach(function (substitution, index) {
                string = string.replace(new RegExp(`\\{${index}\\}`, "g"), substitution);
            });
            return string;
        };

        _send(action, value) {
            this.send(action, this._title, value, {...this.gaDimensions, ...this.gaMetrics}, this.metrics.readingRatio < this.settings.gaBounceLimit);
        }

        _api() {
            if (typeof gtag === "function") {
                return this._sendGTag;
            }
            else if (typeof ga === "function") {
                return this._sendGA;
            }
            else if (typeof dataLayer !== "undefined" && dataLayer.push === "function") {
                return this._sendDataLayer;
            }
            else {
                return this._sendConsole;
            }
        }

        // Google Tag Manager tracking
        _sendDataLayer(action, label, value, fields, nonInteraction) {
            dataLayer.push({
                "event": "gaEvent",
                "eventCategory": this.settings.gaCategory,
                "eventAction": label,
                "eventLabel": label,
                "eventValue": value,
                "eventNonInteraction": nonInteraction,
                ...fields,
            });
        }

        // Global site tag tracking
        _sendGTag(action, label, value, fields, nonInteraction) {
            gtag("event", action, {
                "event_category": this.settings.gaCategory,
                "event_label": label,
                "value": value,
                "non_interaction": nonInteraction,
                ...fields,
            });
        }

        // Google Analytics Universal tracking
        _sendGA(action, label, value, fields, nonInteraction) {
            fields.nonInteraction = nonInteraction;
            ga("send", "event", this.settings.gaCategory, action, label, value, fields);
        }

        // Default when no tracking code is found.
        _sendConsole(action, label, value, fields, nonInteraction) {
            console.log("Google Analytics tracking code missing.\n" + JSON.stringify({
                "category": this.settings.gaCategory,
                "action": action,
                "label": label,
                "value": value,
                "nonInteraction": nonInteraction,
                ...fields,
            }, null, 2));
        }

    }

    // Add a GoogleAnalyticsListener to the measurer.
    if (Kntnt != null && Kntnt.EngagementMetrics != null) {
        Kntnt.EngagementMetrics.measurer.addListener(new GoogleAnalyticsListener());
    }

})();

