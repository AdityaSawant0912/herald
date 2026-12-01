export type HeraldErrorCode =
  | "invalid_config"
  | "unknown_event"
  | "channel_not_allowed"
  | "invalid_targets"
  | "missing_template"
  | "not_implemented";

/** Every error Herald throws on its own behalf. Channel failures never surface through here. */
export class HeraldError extends Error {
  readonly code: HeraldErrorCode;

  constructor(code: HeraldErrorCode, message: string) {
    super(message);
    this.name = "HeraldError";
    this.code = code;
  }
}
