import Measurer from './modules/measuer.js';
import AbstractListener from './modules/abstract-listener.js';

// This code must run in a browser.
if (typeof window === 'undefined') {
  throw new Error('Not running in a web browser?');
}

// Make sure there is a global variable Konzilo acting as namespace.
if (typeof window.Konzilo === 'undefined') {
  window.Konzilo = {};
}

// Add the "sub-namespace" EngagementMetrics containing a measurer object
// and the AbstractListener class.
window.Konzilo.EngagementMetrics = {
  measurer: new Measurer(),
  AbstractListener,
};
