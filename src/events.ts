import type { Channel } from "./channel.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- `any` is how Channel<M, A> is matched regardless of its params */
export type ChannelMap = Record<string, Channel<any, any>>;

/** The message type a channel expects from its templates. */
export type MessageOf<C> = C extends Channel<infer M, any> ? M : never;

/**
 * An event: its allowed channels and one template per channel. `P` is the
 * payload type (type-only, via `__payload`); templates are plain functions.
 */
export interface EventDef<
  P = unknown,
  K extends string = string,
  T extends { readonly [C in K]: (payload: P) => unknown } = {
    readonly [C in K]: (payload: P) => unknown;
  },
> {
  readonly channels: readonly K[];
  readonly templates: T;
  readonly __payload?: P;
}

export type AnyEventDef = EventDef<any, string, any>;
export type PayloadOf<D> = D extends EventDef<infer P, any, any> ? P : never;
export type AllowedChannel<D> = D extends EventDef<any, infer K, any> ? K : never;

/**
 * Curried so the payload type is explicit while channel names are inferred:
 * `defineEvent<{ name: string }>()({ channels: ["slack"], templates: { slack: (p) => ... } })`.
 */
export function defineEvent<P>() {
  return <const K extends string, T extends { [C in K]: (payload: P) => unknown }>(def: {
    channels: readonly K[];
    templates: T;
  }): EventDef<P, K, T> => def;
}

/**
 * What an event must look like against a concrete channel map: every allowed
 * channel is registered, and each template returns that channel's message type.
 */
export type Conform<D, Ch extends ChannelMap> =
  D extends EventDef<infer P, infer K, any>
    ? {
        readonly channels: readonly (K & keyof Ch)[];
        readonly templates: {
          readonly [C in K]: C extends keyof Ch ? (payload: P) => MessageOf<Ch[C]> : never;
        };
      }
    : never;
