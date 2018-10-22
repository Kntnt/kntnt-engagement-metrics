import window from './window.js';

if (typeof window.jQuery === 'undefined') {
  throw new Error('Missing jQuery.');
}

// This should be replaced with a lightweight object containing used methods
// to avoid dependency on jQuery.
export default window.jQuery;
