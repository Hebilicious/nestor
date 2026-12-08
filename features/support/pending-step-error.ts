export class PendingStepError extends Error {
  public constructor(message = "Step is pending") {
    super(message);
    this.name = "PendingStepError";
  }
}
