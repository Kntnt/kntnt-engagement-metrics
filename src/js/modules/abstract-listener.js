export class AbstractListener {

  constructor () {

    if (new.target === AbstractListener) {
      throw new Error("AbstractListener is an abstract class.");
    }

    this.settings = [];

    this.metrics = {
      "readingTime": 0,
      "contentTime": null,
      "readingLength": 0,
      "contentLength": null,
      "scanningDepth": 0,
      "contentDepth": null,
      "readingRatio": 0,
      "scanningRatio": 0,
    };

  }

  run (settings) {
    this.settings = Object.assign({}, this.settings, settings); // Cannot use this._settings = {...this._settings, ...settings} because Babel don't yet support literal object spreading introduced in ES2018.
  }

  update (metrics) {
    this.metrics = metrics;
  }

}
