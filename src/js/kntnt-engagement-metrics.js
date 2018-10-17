import { Measurer } from "./modules/measuer.js";
import { AbstractListener } from "./modules/abstract-listener.js";

// This code must run in a browser.
if (typeof window === "undefined") {
  throw new Error("Not running in a web browser?");
}

// Make sure there is a global variable Kntnt acting as namespace.
if (typeof window.Kntnt === "undefined") {
  window.Kntnt = {};
}

// Add the "sub-namespace" EngagementMetrics containing a measurer object
// and the AbstractListener class.
window.Kntnt.EngagementMetrics = {
  measurer: new Measurer(),
  AbstractListener: AbstractListener,
};
