// 入力欄に付ける制限（文字数の上限など）を、サーバー側の定義から読み取る。
// 例: {...FIELDS.createDeck.name} → maxLength=80
import { Actions } from "../../../server/src/actions";

export interface FieldProps {
  maxLength?: number;
}

type FieldMap = { [K in keyof typeof Actions]: Record<string, FieldProps> };

export function actionFields(): FieldMap {
  const out: Record<string, Record<string, FieldProps>> = {};
  for (const [name, action] of Object.entries(Actions)) {
    const shape = (action.request as unknown as { shape?: Record<string, unknown> })
      .shape;
    const fields: Record<string, FieldProps> = {};
    for (const [key, schema] of Object.entries(shape ?? {})) {
      let s = schema as {
        def?: { type?: string; innerType?: unknown };
        maxLength?: number | null;
      };
      for (let i = 0; i < 5 && s?.def?.innerType; i++) {
        s = s.def.innerType as typeof s;
      }
      if (s?.def?.type === "string" && typeof s.maxLength === "number") {
        fields[key] = { maxLength: s.maxLength };
      }
    }
    out[name] = fields;
  }
  return out as FieldMap;
}
