// The entry of the add-on's script-tag file,
// kntnt-engagement-metrics-matomo.min.js. It takes no attributes, and
// listens for the core's DOM events, so it may come before or after the
// core's tag.
import { boot } from './boot.js'
import { guard } from './warn.js'

guard(boot)()
