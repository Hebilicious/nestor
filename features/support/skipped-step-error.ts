export class SkippedStepError extends Error {
  public constructor(message = "Step was skipped") {
    super(message);
    this.name = "SkippedStepError";
  }
}
