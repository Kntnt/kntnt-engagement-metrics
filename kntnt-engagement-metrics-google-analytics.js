/**
 * Kntnt's Engagement Metrics
 *
 * Version:     1.0.0.
 * Author:      Thomas Barregren
 * Author URI:  https://www.kntnt.com/
 */

(() => {

    if (typeof Kntnt === 'undefined' || typeof Kntnt.EngagementMetrics === 'undefined' || typeof Kntnt.EngagementMetrics.measurer === 'undefined') return;

    class GoogleAnalyticsListener extends Kntnt.EngagementMetrics.AbstractListener {

        constructor() {

            super();

            // Default values for missing arguments in the settings array.
            this.settings = {

                // The minimum number of milliseconds between two reports.
                gaReportInterval: 15000,

                // The maximum number of reports sent per page view.
                // The first report is sent `gaReportInterval` milliseconds
                // after the visitor is assumed to have started reading and
                // the last one when the visitor is assumed to have read
                // the entire document and the rest distributed in between.
                gaMaxReportsPerPageView: 10,

                // Minimum percentage read for non-bounce. That is, events
                // sent up til but not including this reading ratio (in percent)
                // are non-interactive, and thereafter interactive.
                gaBounceLimit: 20,

                // The name of the Google Analytics category to be used.
                gaCategory: 'KNTNT',

                // The name of the Google Analytics action to be used.
                gaAction: 'Engagement Estimation',

                // The name of the Google Analytics label to be used for
                // reading ratio.
                gaLabels: {

                    // The estimated time in seconds a visitor has spent
                    // on reading content.
                    'readingTime': 'Reading Time',

                    // The estimated time in seconds that a visitor need
                    // to read the whole content.
                    'contentTime': 'Content Time',

                    // The estimated number of characters a visitor has read.
                    'readingLength': 'Reading Length',

                    // The number of characters of the whole content.
                    'contentLength': 'Content Length',

                    // The number of vertical pixels a visitors may be assumed
                    // to have read or scanned.
                    'readingDepth': 'Reading Depth',

                    // The number of vertical pixels of the content.
                    'contentDepth': 'Content Depth',

                    // The percentage of all content that the visitor can be
                    // assumed to have read.
                    'readingRatio': 'Reading Ratio',

                    // The percentage of all content that the visitor can be
                    // assumed to have seen ("scanned").
                    'scanningRatio': 'Scanning Ratio'

                },

                // Whether or not a metric should be sent to Google Analytics.
                // Each sent metric is counted by Google Analytics as a hit,
                // and will therefore be debited from the quota of maximum
                // number of hits.
                gaEnabledMetrics: {
                    'readingTime': true,
                    'contentTime': false,
                    'readingLength': true,
                    'contentLength': false,
                    'readingDepth': false,
                    'contentDepth': false,
                    'readingRatio': true,
                    'scanningRatio': true
                }

            };

            this.lastReportedReadingRatio = 0;

            this.send = this.api();

        }

        // Start listening.
        run(settings) {

            // Update settings.
            this.settings = {...this.settings, ...settings};

            // Update the minimum change in the reading ratio
            this._minReadingRatioDiff = 100 / this.settings.gaMaxReportsPerPageView;

            // Start periodically reporting to Google Analytics.
            setInterval(() => this.report(), this.settings.gaReportInterval);

        }

        report() {
            if (this._minReadingRatioDiff <= this.metrics.readingRatio - this.lastReportedReadingRatio) {
                this.lastReportedReadingRatio = this.metrics.readingRatio;
                Object.keys(this.metrics).forEach((metricName) => {
                    if (this.settings.gaEnabledMetrics[metricName]) {
                        this.send(this.settings.gaLabels[metricName], this.settings[metricName], this.metrics.readingRatio < this.settings.gaBounceLimit);
                    }
                });
            }
        }

        api() {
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
        // TODO: TEST IF IT WORKS
        _sendDataLayer(label, value, nonInteraction) {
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
        _sendGTag(label, value, nonInteraction) {
            gtag('event', this.settings.gaAction, {
                'event_category': this.settings.gaCategory,
                'event_label': label,
                'value': value,
                'non_interaction': nonInteraction
            });
        }

        // Google Analytics Universal tracking
        // TODO: TEST IF IT WORKS
        _sendGA(label, value, nonInteraction) {
            ga('send', {
                'hitType': 'event',
                'eventCategory': this.settings.gaCategory,
                'eventAction': this.settings.gaAction,
                'eventLabel': label,
                'eventValue': value,
                'nonInteraction': nonInteraction
            });
        }

        // Default when no tracking code is found.
        _sendConsole(label, value, nonInteraction) {
            console.log("Google Analytics tracking code missing.\n" + JSON.stringify({
                'command': 'event',
                'gaCategory': this.settings.gaCategory,
                'gaAction': this.settings.gaAction,
                'label': label,
                'value': value,
                'nonInteraction': nonInteraction
            }, null, 2));
        }

    }

    // Add a GoogleAnalyticsListener to the measurer.
    if (Kntnt != null && Kntnt.EngagementMetrics != null) {
        Kntnt.EngagementMetrics.measurer.addListener(new GoogleAnalyticsListener());
    }

})();

