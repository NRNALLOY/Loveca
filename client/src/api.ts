// 画面から使う「サーバーへの依頼窓口」。
// 以前はMuseのサーバーへ通信していたが、今はブラウザの中で動く
// サーバー役（local/runtime.ts）へ直接渡す。使い方（api.getState({}) など）は同じ。
// 重い部品（ブラウザ内SQLite）は、最初の依頼が来たときに初めて読み込む。

import type { z } from "zod";
import type { Actions } from "../../server/src/actions";

type A = typeof Actions;

export type LocalApi = {
  [K in keyof A]: (
    args: z.input<A[K]["request"]>,
  ) => Promise<z.output<A[K]["response"]>>;
};

export const api = new Proxy({} as LocalApi, {
  get(_target, name) {
    if (typeof name !== "string") return undefined;
    return async (args: unknown) => {
      const { callAction } = await import("./local/runtime");
      return callAction(name, args);
    };
  },
});

export type ApiRequest<C, K extends keyof C> = C[K] extends (
  args: infer P,
) => unknown
  ? P
  : never;
export type ApiResponse<C, K extends keyof C> = C[K] extends (
  ...args: never[]
) => Promise<infer R>
  ? R
  : never;
