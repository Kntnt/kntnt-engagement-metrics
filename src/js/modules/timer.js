export class Timer {

  constructor (stopTime) {

    // The time when the timer should stop itself.
    this.stopTime = stopTime;

    // True if timer has reached its stop time, false otherwise.
    this.isFinished = false;

    // True if timer is paused, false otherwise.
    this.isPaused = false;

    // The timer is periodically updated. If the measured time reach
    // the stop time between two updates, this attribute will contain
    // the exceeding time. If another timer should have started a tick
    // at the same time as the this reached stop time, the former can
    // be adjusted by copying this attribute before its next tick.
    this.residual = 0;

    // Private.
    this.time = 0;

    // Private.
    this._targetRatio = 0;

    // Private.
    this._tickStartTime = null;

  }

  // Sets the ratio between the time of this timer and its max time
  // at which the current target is reached.
  set targetRatio (targetRatio) {
    this._targetRatio = targetRatio;
    if (this.isTargetReached) this.stop();
  }

  // Returns true if this timer has reached its current target as
  // expressed by the target ratio.
  get isTargetReached () {
    return this.time >= this._targetRatio * this.stopTime;
  }

  // Returns true if this timer will advanced when tick() is called.
  get isActive () {
    return !(this.isPaused || this.isTargetReached || this.isFinished);
  }

  // Returns true if this timer has a running tick.
  get isRunning () {
    return this._tickStartTime !== null;
  }

  pause () {
    this.isPaused = true;
    this.stop();
  }

  resume () {
    this.isPaused = false;
  }

  stop () {
    this._tickStartTime = null;
  }

  tick () {

    // Return if this timer doesn't run.
    if (!this.isActive) return;

    // Make a note of current time, to be used throughout the tick.
    const now = Date.now();

    // Make a note of the start time of the previous tick.
    const tickStartTime = this._tickStartTime;

    // Set the start time of the next tick.
    // The start time is residual time before now.
    this._tickStartTime = now - this.residual;

    // The setBackTime is now consumed and must therefore be reset.
    this.residual = 0;

    // Return if there were no previous tick.
    if (tickStartTime === null) return;

    // Update the timer.
    this.time += now - tickStartTime;

    // Stop timer if the target is reached.
    if (this.isTargetReached) {
      this.stop();
    }

    // If this timer has reached or exceed its stop time, it is
    // finished, so let's set its time to its stop time and store
    // the residual time.
    if (this.time >= this.stopTime) {
      this.isFinished = true;
      this.residual = this.time - Math.min(this.time, this.stopTime);
      this.time = this.stopTime;
    }

  }

}
