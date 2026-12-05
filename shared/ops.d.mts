export const MAX_OPS_PER_BEAT: number;
export function validateOps(input: unknown, opts?: { stepId?: string; max?: number }): { ops: Array<Record<string, any> & { op: string }>; dropped: string[] };
export function actionToOps(action: string | null): Array<Record<string, any>>;
