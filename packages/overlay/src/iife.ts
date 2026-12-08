// The entry of the overlay's script-tag file,
// kntnt-engagement-metrics-overlay.min.js. It is configured by its own tag's
// data- attributes (ADR-0012), which can be read only while the file runs:
// document.currentScript is null afterwards, and in a module script.
import { boot } from './boot.js'
import { ownScript } from './dom.js'
import { guard } from './warn.js'

guard(() => boot(ownScript()))()
