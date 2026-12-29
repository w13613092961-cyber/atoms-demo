declare module "@babel/standalone" {
  export function transform(
    code: string,
    options?: {
      filename?: string;
      sourceType?: "script" | "module" | "unambiguous";
      presets?: Array<string | [string, Record<string, unknown>]>;
    }
  ): { code?: string | null };
}
