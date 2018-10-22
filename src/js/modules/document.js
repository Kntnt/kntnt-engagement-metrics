import window from './window.js';

const { document } = window;

// Fake the Page Visibility API in case this code is running with help of
// polyfill in a browser so archaic that there is not even vendor prefixed
// versions that polyfill can use (e.g. IE 9).
if (typeof document.visibilityState === 'undefined') {

  document.hidden = false;

  document.visibilityState = 'visible';

  if (typeof window.addEventListener !== 'undefined') {

    window.addEventListener('focus', () => {
      document.hidden = false;
      document.visibilityState = 'visible';
      const event = document.createEvent('HTMLEvents');
      event.initEvent('visibilitychange', true, true);
      document.dispatchEvent(event);
    }, true);

    window.addEventListener('blur', () => {
      document.hidden = true;
      document.visibilityState = 'hidden';
      const event = document.createEvent('HTMLEvents');
      event.initEvent('visibilitychange', true, true);
      document.dispatchEvent(event);
    }, true);

  }

}

export default document;
